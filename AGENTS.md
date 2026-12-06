# AGENTS.md

Canvaspace：把对话组织成「可回溯画布」的 AI 工作台。仓库由三个**相互独立**的服务组成，没有 monorepo 工作区工具（无 pnpm workspace / lerna），所有 npm 命令都必须在对应子目录内执行。

| 目录 | 服务 | 技术栈 | 端口 |
| --- | --- | --- | --- |
| `web/` | 前端画布 | React 18 + Vite 4 + TS + `@xyflow/react` + Zustand + Ant Design | 5173 |
| `server/` | 后端 API | Node 20 + Fastify 4 + Prisma 5 + SQLite | 3011 |
| `llm/` | 模型网关 | Python 3.10+ + FastAPI + OpenAI SDK | 8000 |

请求链路：浏览器 → `web` 5173（Vite 代理 `/api`、`/uploads`）→ `server` 3011 → `llm` 8000 → OpenAI 兼容模型服务。

## 环境要求

- **必须使用 Node 20**（见 `.nvmrc`）。用 Node 16 运行 Vitest 会直接崩在 `crypto.getRandomValues is not a function`，与代码无关。先执行 `nvm use`（未安装则 `nvm install 20`）再跑任何 npm 命令。
- Python 侧使用仓库内已有的虚拟环境 `llm/.venv`（`source llm/.venv/bin/activate`）。
- `server/.env`、`llm/.env` 已存在且被 gitignore。注意 `server/src/env.ts` 里 `PORT` 的默认值是 `3001`，与 Vite 代理目标 `3011` 不一致——删掉或改动 `server/.env` 会导致前端全部请求失败。

## 常用命令

```bash
# 前端
cd web && npm test                 # vitest run（14 个用例）
cd web && npx tsc --noEmit         # 类型检查
cd web && npm run dev              # 开发服务器
cd web && npm run build            # tsc && vite build

# 后端
cd server && npm test              # vitest run（7 个用例）
cd server && npx tsc -p tsconfig.json --noEmit
cd server && npm run dev           # ts-node src/index.ts
cd server && npm run prisma:push   # 同步 schema 到 SQLite
cd server && npm run prisma:generate

# 模型网关（无测试）
cd llm && source .venv/bin/activate
uvicorn app.main:app --host 127.0.0.1 --port 8000
LLM_MOCK=1 uvicorn app.main:app --port 8000   # 无 API Key 时用固定示例内容验证画布与流式
```

仓库没有配置 ESLint / Prettier / Biome，**不要新增格式化工具或配置文件**，按现有代码风格手写即可（2 空格缩进、单引号、语句结尾加分号）。

## 关键文件

- `server/src/services/stream.ts`：整个后端最核心的文件（约 580 行）。SSE 会话表、并发名额、按用户轮转的排队、超时中止、重新生成作废全部在这里，且状态保存在**进程内存**中（`entries`、`waiting`、`userQueues`、`activeByUser`）。因此当前实现只支持单实例部署，多实例方案见 `docs/生成并发限制与排队机制.md` 第 9 节。
- `server/src/services/context.ts`：沿 `parentId` 回溯祖先链 + 引用节点 + 附件抽取文本，组装模型输入。
- `server/src/routes/canvases.ts`：`POST /api/canvases/:id/turns` 一轮消息可创建 1 个用户节点和 2-4 个助手节点（多模型对比，规则见 `services/turns.ts`）。
- `web/src/components/canvas/layout.ts`：竖向布局算法，**故意手写，不要换成 dagre / elkjs**。它的核心规则是 `childY = parentY + heightOf(parent) + GAP_Y`，即每个分支的纵向间距只取决于自己父节点的高度；dagre / elkjs 的 layered 算法是按 rank 对齐的，同层共用一个 y，会把 `docs/画布分支布局错位与纵向空白问题排查与修复.md` 第 4 节修掉的「长回复把其他分支一起推下去」问题重新引入。两个库同样要求把节点宽高作为输入，所以也解决不了下面的高度问题。
- 节点高度有两条来源：`layout.ts` 的 `estimateHeight` 只用于首帧兜底（按字符数粗估），真实高度由 React Flow 测量后经 `CanvasBoard.tsx` 的 `onNodesChange`（`dimensions` 变更）事件回填；`getInternalNode` 全量扫描只保留挂载与结构变化后的 80ms / 500ms 两次兜底补测。不要再加定时轮询。
- `web/src/stores/canvasStore.ts`：Zustand 单一数据源（`nodes` map + `order` 数组），SSE 增量直接写入这里。
- `llm/app/prompt.py`：上下文超预算时从最老的历史丢弃，始终保留最近两轮。

## 跨服务契约（改动时必须同步）

节点状态与 SSE 事件是字符串字面量，散落在前后端多处，没有共享类型定义：

- 状态：`QUEUED` | `PENDING` | `STREAMING` | `DONE` | `WAITING_APPROVAL` | `REJECTED` | `CANCELLED` | `ERROR`
  出现在 `web/src/api/types.ts:2`、`web/src/components/canvas/NodeCard.tsx:63`（中文标签）、`web/src/pages/Canvas.tsx:143`、`server/src/services/stream.ts`、`server/src/routes/nodes.ts`，以及数据库 `Node.status` 列（无枚举约束，是纯字符串）。
- SSE 事件：`status` | `snapshot` | `delta` | `done` | `cancelled` | `error`
  由 `server/src/services/stream.ts` 发出，`web/src/api/sse.ts` 用 fetch 手动解析（不是 `EventSource`）。

新增状态或事件时，上面每一处都要改，否则前端会静默丢弃未知事件。

## 数据库

- Prisma + SQLite，schema 在 `server/prisma/schema.prisma`。**没有 migrations 目录**，改 schema 后执行 `npm run prisma:push` 直接同步（本地开发库，无历史可回放）。
- `server/prisma/dev.db*` 与 `server/uploads/` 是本地运行时数据，已被 gitignore，不要提交、不要清空。
- 用户可见的报错信息、注释、文档一律使用中文（例如 `throw new Error('节点不存在')`），保持一致。

## 测试约定

- 测试文件与被测文件同目录，命名 `*.test.ts`，用 Vitest 的 `describe` / `it`，用例名写中文。
- 现有测试只覆盖**纯函数**（`turns.ts`、`usage.ts`、`layout.ts`、`exportFormat.ts`），没有 React/DOM 测试、没有 HTTP 集成测试、Python 侧没有测试。新加测试请沿用纯函数 + 直接 import 的方式，不要引入 testing-library、supertest 等新依赖。
- `web/src/components/canvas/layout.test.ts` 顶部复制了一份布局常量（`PADDING`、`GAP_X`、`GAP_Y` 等），改 `layout.ts` 里的常量时要同步改测试文件。
- `server/tsconfig.json` 的 `exclude` 已排除 `src/**/*.test.ts`，测试不会被编译进 `dist`。

## 文案与本地化

所有用户可见文案都配置化，不要在新代码里直接写中文字面量：

- 前端：`web/src/locales/zh-CN.ts` 是扁平点分键的文案表，用 `web/src/locales/index.ts` 的 `t('key', { param })` 读取，占位符写 `{param}`。运行时才能确定的键（例如按状态拼出的 `node.status.<STATUS>`）先用 `hasMessage()` 收窄再传给 `t()`。
- 前端日期格式化统一走 `web/src/utils/datetime.ts`，不要直接 `new Intl.DateTimeFormat('zh-CN', ...)`。
- 接口错误用 `errorMessage(error)`（`web/src/api/client.ts`）取文案：优先按服务端返回的 `code` 命中 `api.<CODE>` 键，缺失时回退到服务端下发的 `message`。
- 服务端：`server/src/messages.ts` 是文案表 + 错误码来源，路由里用 `sendError(reply, status, 'CODE')` 返回，响应体形如 `{ code, message }`。
- 新增服务端错误码时，同时在 `web/src/locales/zh-CN.ts` 补一条 `api.<CODE>`，两边文案可以不同（前端以自己的为准）。
- 日志文案（`req.log.warn(...)`）与开发者不变量报错（如 `throw new Error('NodeActionsContext 未初始化')`）不入文案表，保持硬编码。

## 提交约定

- Conventional Commits + 中文描述，例如 `chore: 初始化 CanvasSpace 项目`。
- 设计文档写在 `docs/`（中文），重大方案与问题排查记录都在里面；新增功能涉及布局、并发、流式时，优先在 `docs/` 补一篇说明并在 `README.md` 的「设计文档」列表里挂链接。
