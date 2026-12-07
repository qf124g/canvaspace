# Canvaspace

Canvaspace 是一个把对话组织成「可回溯画布」的 AI 工作台：每次提问都会在画布上生成一个节点，可以基于任意节点继续追问、分叉出不同方案，也可以让多个模型同时回答同一个问题并排对比；同时支持在画布上直接生成图片，并通过 MCP 把画布交给 AI Agent 操作。

仓库地址：<https://github.com/qf124g/canvaspace>

## 界面预览

| 画布总览                                    | 画布细节                                           |
| --------------------------------------- | ---------------------------------------------- |
| ![画布总览](docs/screenshots/02-canvas.png) | ![画布细节](docs/screenshots/03-canvas-detail.png) |

| 首页与输入区                              | 多模型对比                                     |
| ----------------------------------- | ----------------------------------------- |
| ![首页](docs/screenshots/01-home.png) | ![多模型对比](docs/screenshots/04-compare.png) |

| 用量统计                                   | 只读分享页                                  |
| -------------------------------------- | -------------------------------------- |
| ![用量统计](docs/screenshots/05-usage.png) | ![只读分享](docs/screenshots/06-share.png) |

## 功能

- **多模型并行对比**：一次发送可选择多个模型，每个模型生成一个助手节点，同时流式输出。
- **分支对话树**：基于任意节点继续追问，形成可回溯的分支结构；节点位置自动布局，单个子节点链路保持竖直。
- **引用上下文**：按住 Cmd / Ctrl 点击其他节点，把节点内容作为额外参考加入下一次生成。
- **附件与文本抽取**：支持上传文本、PDF、Word 等文件；文本会随节点进入模型上下文，图片以缩略图展示。
- **图片生成节点**：在输入区切换到「生图」，选择 FLUX 等模型与尺寸，生成结果直接作为节点挂到画布分支上，支持停止与重新生成。
- **MCP Server**：通过 stdio 把画布读取、节点创建/修改与图片生成暴露给本地 AI Agent。
- **流式与断线重连**：SSE 增量输出；刷新页面会重新接上正在生成或排队中的节点，不重复发起请求。
- **生成可控**：支持停止、重新生成、超时中止，以及可选的生成结果人工审批。
- **并发限制与排队**：每用户与全局双层并发上限，超额任务进入等待队列，按用户轮转放行。
- **分享与导出**：生成只读分享链接；支持导出 Markdown、JSON 与当前视图 PNG。
- **用量与链路追踪**：记录每次生成的 token 用量、上下文节点、首 token 耗时、错误等执行信息。

## 架构

```mermaid
flowchart LR
  Browser[浏览器] -->|HTTP / SSE| Web[Web<br/>React + Vite]
  Web -->|/api 代理| Server[Server<br/>Fastify + Prisma]
  Server -->|/generate、/images/generations| LLM[LLM Service<br/>FastAPI]
  LLM -->|OpenAI 兼容协议| Provider[模型服务<br/>文本 / 图片模型]
  Agent[本地 AI Agent] -->|MCP stdio| Server
  Server --> DB[(SQLite)]
  Server --> Uploads[(本地 uploads 目录)]
```

三层职责：

| 层    | 目录        | 职责                              | 技术栈                                                                       |
| ---- | --------- | ------------------------------- | ------------------------------------------------------------------------- |
| 前端   | `web/`    | 画布渲染、节点交互、SSE 接收与增量合并、分享页       | React 18、Vite 4、TypeScript、React Flow（`@xyflow/react`）、Zustand、Ant Design |
| 后端   | `server/` | 认证、会话、画布与节点、附件存储、生成调度与并发排队、用量统计 | Node 20、Fastify 4、Prisma 5、SQLite                                         |
| 模型网关 | `llm/`    | 模型列表、消息组装、流式生成、图片生成             | Python、FastAPI、OpenAI SDK                                                 |

生成调度、流式推送与排队都在 `server/src/services/stream.ts` 中完成；前端布局算法在 `web/src/components/canvas/layout.ts`。

文案全部配置化：前端界面文案集中在 `web/src/locales/zh-CN.ts`，通过 `t('key')` 读取；服务端产出的文案集中在 `server/src/messages.ts`，接口返回稳定的 `code`，前端可以用 `api.<CODE>` 键覆盖为自己的语言，缺失时回退到服务端下发的 `message`。当前只有简体中文一份文案表，新增语言时复制键结构并在 `locales/index.ts` 的 `catalogs`、`antdCatalogs`、`intlLocales` 中登记即可，TypeScript 会校验键是否齐全。

## 目录结构

```text
.
├── web/                  # 前端
│   ├── src/
│   │   ├── components/   # 画布、节点、输入区、Markdown 渲染
│   │   ├── pages/        # 登录、首页、画布、分享页、用量
│   │   ├── stores/       # Zustand 状态
│   │   ├── api/          # HTTP 与 SSE 客户端
│   │   ├── locales/      # 文案表与 t()，界面文案统一在此配置
│   │   └── utils/        # 导出、日期格式化等工具
│   └── vite.config.ts    # 开发代理：/api、/uploads -> 3011
├── server/               # 后端
│   ├── src/
│   │   ├── routes/       # 认证、画布、节点、上传、模型、图片、用量
│   │   ├── services/     # 生成调度、上下文组装、图片生成、用量
│   │   ├── mcp/          # MCP Server（stdio）
│   │   ├── messages.ts   # 服务端文案表与错误码
│   │   └── env.ts        # 服务端配置
│   ├── prisma/           # schema 与 SQLite 数据库
│   └── uploads/          # 附件存储（运行时创建）
├── llm/                  # Python 模型网关
│   └── app/
│       ├── generate.py   # /models 与 /generate
│       ├── images.py     # /image-models 与 /images/generations
│       ├── prompt.py     # 上下文裁剪与消息组装
│       └── config.py     # 模型服务配置
└── docs/                 # 设计与问题排查文档
```

## 快速开始

环境要求：

- Node.js 20（见 `.nvmrc`）
- Python 3.10+
- npm

需要分别启动三个服务，建议开三个终端。

### 1. 启动模型网关（8000）

```bash
cd llm
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# 编辑 .env，填入 LLM_BASE_URL 与 LLM_API_KEY
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

没有 API Key 时可以先开启 mock 模式验证画布与流式渲染：

```bash
LLM_MOCK=1 uvicorn app.main:app --host 127.0.0.1 --port 8000
```

模型网关配置（`llm/.env`）：

| 变量                  | 说明                                 | 默认值                           |
| ------------------- | ---------------------------------- | ----------------------------- |
| `LLM_BASE_URL`      | OpenAI 兼容服务的 Base URL              | `https://api.deepseek.com/v1` |
| `LLM_API_KEY`       | 模型服务密钥                             | 空                             |
| `LLM_MODELS`        | 固定模型列表，逗号分隔；留空则请求上游 `/models` 动态获取 | 空                             |
| `MODELS_CACHE_TTL`  | 模型列表缓存秒数                           | `300`                         |
| `LLM_MOCK`          | 为 `1` 时返回固定示例内容                    | `0`                           |
| `MAX_CONTEXT_CHARS` | 上下文最大字符数，超出时丢弃最老的历史                | `24000`                       |
| `SYSTEM_PROMPT`     | 系统提示词（可选）                          | 内置默认值                         |
| `IMAGE_BASE_URL`    | 图片模型 OpenAI 兼容服务地址                | `https://api.siliconflow.cn/v1` |
| `IMAGE_API_KEY`     | 图片模型密钥                             | 空                             |
| `IMAGE_MODELS`      | 生图模型列表，`id` 或 `id:展示名`，逗号分隔        | 空（内置 FLUX.1）                 |
| `IMAGE_MOCK`        | 为 `1` 时用本地 SVG 占位图跑通图片节点链路         | `0`                           |

没有图片密钥时，可用 `IMAGE_MOCK=1` 启动网关验证完整生图流程。

### 2. 启动后端（3011）

```bash
cd server
cp .env.example .env
npm install
npm run prisma:push
npm run dev
```

后端配置（`server/.env`）：

| 变量                                  | 说明            | 默认值                     |
| ----------------------------------- | ------------- | ----------------------- |
| `DATABASE_URL`                      | SQLite 连接串    | `file:./dev.db`         |
| `PORT`                              | 服务端口，需与前端代理一致 | `3011`                  |
| `COOKIE_NAME`                       | 会话 Cookie 名称  | `sid`                   |
| `LLM_SERVICE_URL`                   | 模型网关地址        | `http://127.0.0.1:8000` |
| `UPLOAD_DIR`                        | 附件存储目录，相对启动目录 | `./uploads`             |
| `GENERATION_TIMEOUT_MS`             | 单次生成超时时间      | `300000`                |
| `GENERATION_MAX_CONCURRENCY`        | 每个用户同时生成上限    | `2`                     |
| `GENERATION_GLOBAL_MAX_CONCURRENCY` | 全进程同时生成上限     | `8`                     |

### 3. 启动前端（5173）

```bash
cd web
npm install
npm run dev
```

打开 <http://127.0.0.1:5173> ，注册账号后即可创建画布。

## 常用脚本

| 目录       | 命令                                 | 说明                        |
| -------- | ---------------------------------- | ------------------------- |
| `web`    | `npm run dev`                      | 开发服务器（5173，代理到 3011）      |
| `web`    | `npm run build`                    | 类型检查并构建                   |
| `web`    | `npm test`                         | 运行 Vitest 用例              |
| `server` | `npm run dev`                      | 以 ts-node 启动开发服务          |
| `server` | `npm run build` / `npm start`      | 编译并运行                     |
| `server` | `npm run prisma:push`              | 同步 Prisma schema 到 SQLite |
| `server` | `npm test`                         | 运行 Vitest 用例              |
| `server` | `npm run mcp`                      | 启动 MCP Server（stdio）       |
| `llm`    | `uvicorn app.main:app --port 8000` | 启动模型网关                    |

MCP Server 通过 stdio 启动，需要指定操作账号：

```bash
cd server
MCP_USER_EMAIL=you@example.com npm run mcp
```

客户端配置与工具说明见 [MCP Server 技术方案](docs/MCP-Server技术方案.md)。

## 主要接口

除注册、登录、分享页外，接口都需要登录态 Cookie。

| 方法   | 路径                                     | 说明                   |
| ---- | -------------------------------------- | -------------------- |
| POST | `/api/auth/register`、`/api/auth/login` | 注册、登录                |
| GET  | `/api/canvases`                        | 画布列表                 |
| POST | `/api/canvases`                        | 新建画布                 |
| GET  | `/api/canvases/:id`                    | 画布与节点详情              |
| POST | `/api/canvases/:id/turns`              | 发送一轮消息，创建用户节点与若干助手节点 |
| POST | `/api/canvases/:id/images`             | 创建一次图片生成，返回用户节点与图片节点 |
| GET  | `/api/nodes/:id/stream`                | SSE 订阅生成过程           |
| POST | `/api/nodes/:id/stop`、`/regenerate`    | 停止、重新生成              |
| POST | `/api/nodes/:id/approval`              | 审批助手节点结果             |
| GET  | `/api/nodes/:id/trace`                 | 生成链路详情               |
| POST | `/api/uploads`                         | 上传附件                 |
| GET  | `/api/models`                          | 可用模型列表               |
| GET  | `/api/image-models`                    | 可用生图模型列表             |
| GET  | `/api/usage/summary`                   | 用量汇总                 |
| GET  | `/api/share/:token`                    | 只读分享数据               |

## 部署说明

- 当前实现面向单实例：SQLite 数据库、本地附件目录、进程内生成调度。
- 多实例部署需要共享数据库与对象存储，并引入 Redis 承担并发名额、排队与流式广播，方案见 [生成并发限制与排队机制](docs/生成并发限制与排队机制.md) 第 9 节。
- 前端静态构建产物可部署到任意静态服务器，但需要把 `/api` 与 `/uploads` 反向代理到后端。

## 设计文档

- [画布实现方案与技术要点](docs/画布实现方案与技术要点.md)
- [长回复节点定位问题排查与修复](docs/长回复节点定位问题排查与修复.md)
- [画布分支布局错位与纵向空白问题排查与修复](docs/画布分支布局错位与纵向空白问题排查与修复.md)
- [生成并发限制与排队机制](docs/生成并发限制与排队机制.md)
- [图片生成节点技术方案](docs/图片生成节点技术方案.md)
- [MCP Server 技术方案](docs/MCP-Server技术方案.md)
- [生成任务可控性技术方案](docs/生成任务可控性技术方案.md)
- [V1 方案与迭代计划](docs/V1-方案与迭代计划.md)
- [V2 画布分享导出对比用量](docs/V2-画布分享导出对比用量.md)
- [V3 大会话性能专项迭代计划](docs/V3-大会话性能专项迭代计划.md)
