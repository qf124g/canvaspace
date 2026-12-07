# MCP Server 技术方案

## 1. 目标

把画布能力以 MCP（Model Context Protocol）工具的形式暴露给本地 AI Agent，让 Agent 能够：

- 列出并读取当前用户的画布与节点树。
- 创建、批量创建、更新文本节点。
- 触发生成图片并把结果写回画布。

实现位置：`server/src/mcp/index.ts`，通过 stdio 与本地 Agent 通信。

## 2. 传输与身份

- **传输**：`StdioServerTransport`，Agent 启动子进程后通过标准输入输出交换 JSON-RPC 消息。
- **身份**：环境变量 `MCP_USER_EMAIL` 指定操作哪个账号，进程启动时查询用户，之后所有工具都限定在该用户的数据范围内。
- **运行位置**：与后端共用同一份 Prisma 与 SQLite 数据库，因此只适合在开发机或受信任的本机环境运行。
- 标准输出只用于 MCP 协议，日志统一写入标准错误，避免污染协议流。

## 3. 工具清单

| 工具 | 参数 | 行为 |
| --- | --- | --- |
| `list_canvases` | 无 | 返回当前用户的画布 id、标题、节点数、更新时间 |
| `get_canvas` | `canvasId` | 返回画布与全部节点，含父子关系、状态、参数、图片附件 URL |
| `create_node` | `canvasId`、`parentId?`、`role?`、`content`、`model?` | 创建完成态的文本节点 |
| `create_nodes` | `canvasId`、`nodes[]` | 批量创建文本节点，单次最多 50 个 |
| `update_node` | `nodeId`、`content?`、`model?`、`status?`、`error?` | 回写文本节点内容或状态 |
| `generate_image` | `canvasId`、`parentId?`、`prompt`、`model?`、`size?` | 创建用户提示节点与图片节点，等待生图完成后返回附件 URL |

约束：

- 所有画布与节点都会校验归属，跨用户访问直接返回错误。
- `create_node` / `create_nodes` 的父节点必须属于同一张画布。
- `update_node` 只允许更新文本节点，避免破坏图片节点的附件关系。
- `generate_image` 直接调用共用的生图服务，不经过 HTTP 排队；模型省略时使用网关返回的第一个生图模型。

## 4. 代码结构

```text
server/src/mcp/index.ts        # MCP 服务入口、工具注册、参数校验
server/src/services/image.ts   # createImageTurnNodes / generateImageForNode
server/src/prisma.ts           # 复用后端 Prisma Client
server/src/env.ts              # 复用 LLM_SERVICE_URL、UPLOAD_DIR 等配置
```

依赖：

- `@modelcontextprotocol/sdk`：MCP 服务端与 stdio 传输。
- `zod`：工具参数 Schema。

启动脚本：

```json
{
  "scripts": {
    "mcp": "ts-node src/mcp/index.ts"
  }
}
```

## 5. 客户端配置

以 Claude Desktop / Cursor 之类的本地 MCP 客户端为例：

```json
{
  "mcpServers": {
    "loop-canvas": {
      "command": "npm",
      "args": ["run", "mcp"],
      "cwd": "/absolute/path/to/loop_canvas/server",
      "env": {
        "MCP_USER_EMAIL": "you@example.com",
        "CANVAS_BASE_URL": "http://127.0.0.1:3011"
      }
    }
  }
}
```

可选环境变量：

| 变量 | 说明 |
| --- | --- |
| `MCP_USER_EMAIL` | 必填，工具操作的目标账号 |
| `CANVAS_BASE_URL` | 生成附件 URL 使用的外部地址，默认 `http://127.0.0.1:3011` |
| `MCP_IMAGE_MODEL` | 固定生图模型，省略时从网关 `/image-models` 获取第一个 |

客户端配置里的 `cwd` 必须是绝对路径；如果使用 nvm，建议把 `command` 指向当前 Node 版本的绝对路径，避免客户端环境读不到 `npm`。

## 6. 安全边界

- 仅通过 stdio 与单个本地进程通信，不监听网络端口，不存在远程暴露面。
- 用户身份来自启动环境变量，一个进程只能操作一个账号。
- 工具具备数据库写入与文件写入能力，属于高权限本地工具，应只配置在受信任的 Agent 客户端中。
- `generate_image` 会同步等待图片生成完成，耗时取决于上游服务，客户端需要允许较长调用时间。

## 7. 验证方式

已完成的最小验证：

1. 启动 MCP 进程，完成 `initialize` 握手。
2. `tools/list` 返回 6 个工具。
3. `tools/call list_canvases` 返回演示账号的画布列表。
4. `tools/call generate_image` 成功创建节点、生成图片并写入附件。

验证脚本通过 JSON-RPC 逐行读写标准输入输出，与真实 MCP 客户端行为一致。

## 8. 后续扩展

- 增加 Streamable HTTP 传输，支持远程 Agent 与 Token 鉴权。
- 增加画布级操作工具：删除节点、移动节点、导出 Markdown。
- 为工具调用记录审计日志，区分读操作与写操作。
- `generate_image` 接入正式任务队列，避免绕过并发限制。