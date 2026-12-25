# 知工 KNO-OS — 本地 MCP Server 与 HTTP 收件箱 API

当前支持多知识网独立文件布局（0.10.0 起）：`KNO_DB_PATH` 仍指向总库 `kno_os.db`，读取层会自动从总库同级的 `maps/<id>.db` 读取全部知识网节点；旧单库布局也兼容。MCP/本地 API 只读网文件（`query_only`，读完立即关闭），不会直接修改知识网数据；`propose_graph_patch` 只写入总库待审批队列。

这两个本地工具让外部程序（Claude Desktop / Cherry Studio 等支持 MCP 的客户端、浏览器扩展、手机快记页面）和知工协作。它们**不在桌面安装包里自动启动**，需要单独运行；都可以在同一个公开源码仓库的 `mcp-server/` 目录找到。

## 运行环境

- **Node.js 22.13+ 或 24**（依赖内置 `node:sqlite`；推荐 Node 24）。
- 先启动过一次知工桌面版，让本机数据库 `%APPDATA%\com.knoos.desktop\kno_os.db` 存在（或用 `KNO_DB_PATH` 指向别的库文件）。
- 不需要 `npm install`；只使用 Node 内置模块。
- Windows 下如果不想每次手动敲命令，可双击同目录的 `.cmd`（需要 Node 在 PATH 中；若通过 nvm 等安装，请先确认 `node --version` 可用）。

## 一、MCP Server（stdio）

```powershell
node mcp-server/index.mjs
```

或 Windows：双击/运行 `mcp-server/start-mcp.cmd`。

协议：readline 逐行 JSON-RPC 2.0，stdout 只输出协议 JSON，诊断信息都走 stderr。支持协议版本回显（2024-11-05 / 2025-03-26 / 2025-06-18），支持 `initialize`、`ping`、`tools/list`、`tools/call`。

### 4 个工具

| 工具 | 类型 | 作用 |
| --- | --- | --- |
| `search_knowledge` | 只读 | 按关键词查询知识库（参数化 LIKE，转义 `% _ !`；最多 20 条） |
| `get_node_evidence` | 只读 | 根据节点 id 或标题拿总结、状态、标签、前置/相关节点、自测题、出处证据 |
| `list_due_reviews` | 只读 | 按**本地日期**列出到期的自测题与待补题节点 |
| `propose_graph_patch` | **只写待审批队列** | 提交 `{reason?, addNodes?, addNotes?, addQuizzes?}`，写入 `settings.pending_graph_patches`；**绝不直接修改节点/自测/便签** |

`propose_graph_patch` 与应用内同样的严格校验：不合法 JSON/空标题/未知节点类型/把状态写成 `mastered` 或 `review`/超长内容都会报错，不会入队；合法提案在知工「个人中心 → 补丁 Diff」显示预览，**必须你点批准才写入**。`queued:true` 只代表进入了待审批队列，不代表已修改知识图。

### 在 MCP 客户端中配置

以 Claude Desktop 为例，在客户端的 MCP 配置里填（把路径换成你电脑上的实际路径；Windows 路径建议用正斜杠或双反斜杠）：

```json
{
  "mcpServers": {
    "kno-os": {
      "command": "node",
      "args": ["C:/path/to/kno-os/mcp-server/index.mjs"],
      "env": {
        "KNO_DB_PATH": "C:/Users/<你的用户名>/AppData/Roaming/com.knoos.desktop/kno_os.db"
      }
    }
  }
}
```

如果客户端找不到 `node`，把 `command` 改成你电脑上 node.exe 的完整路径。环境变量 `KNO_DB_PATH` 可省略，省略时使用 `%APPDATA%\com.knoos.desktop\kno_os.db`。如果你的客户端不支持 `env`，数据库默认位置在 Windows 上可直接使用。

### 安全

- MCP Server 以你的 Windows 账号权限直接打开数据库；只运行你信任的客户端和脚本。
- `propose_graph_patch` 只写队列；请保留应用内审批的校验/幂等逻辑，不要直接把 MCP 的返回当作“已写入知识图”。
- MCP 不读取 AI API Key，也不会把内容发到网络。

## 二、本地 HTTP 收件箱 API（给浏览器扩展与手机快记用）

```powershell
node mcp-server/local-api.mjs
```

默认只监听 `http://127.0.0.1:4177`（仅本机可访问）；Windows 可运行 `mcp-server/start-local-api.cmd`。

### 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `KNO_PORT` | `4177` | 监听端口 |
| `KNO_HOST` | `127.0.0.1` | 监听地址；设为 `0.0.0.0` 时才可被局域网访问 |
| `KNO_DB_PATH` | `%APPDATA%\com.knoos.desktop\kno_os.db` | 数据库路径 |
| `KNO_API_TOKEN` | 空 | 设置后所有 API 请求都要带 `Authorization: Bearer <令牌>`（常量时间比较） |

**安全约束**：如果 `KNO_HOST` 不是回环地址（例如 `0.0.0.0`）且没有设置 `KNO_API_TOKEN`，服务会拒绝启动。显示令牌在 HTTP 中为明文，只应在可信家庭 Wi-Fi 使用；不要直接映射到公网。Windows 可运行 `start-local-api-lan.cmd`，它会要求输入至少 16 位的访问令牌并设置 `KNO_HOST=0.0.0.0`。

### 接口

- `GET /api/health` → `{ok:true, service:"kno-os-local-api", version, db}`
- `GET /api/search?q=关键词` → 最多 20 条搜索命中（空 q 返回空数组；>100 字返回 400；参数化 LIKE + 通配符转义）
- `POST /api/inbox`（`Content-Type: application/json`）：
  - 新建便签：`{ "type":"note", "text":"…", "tag":"手机快记", "id":"可选的 nt_xxx" }`
  - 导入对话卡：`{ "type":"dialogue_card", "title":"…", "sourceApp":"…", "body":"我：…\n\nAI：…", "turns":[{"role":"user|assistant","text":"…"}], "id":"可选 ac_xxx" }`（`turns` 可省略，服务会尝试解析 `我：/AI：` 格式）
  - 支持客户端生成幂等 id（`nt_` / `ac_` + 6–64 位安全字符）；同 id 重复提交返回 200 `{duplicate:true}`；不同类型同 id 返回 409。
  - 新建成功返回 201 `{ok:true, id, type, duplicate:false}`；请求体上限 1MB；未知 type 400；错误 Content-Type 415；纯文本空 400；路径未知 404。
  - 写入的便签带 `origin:"local-api"`；桌面知工每 3 秒（以及窗口重新获得焦点时）自动合并到「收集 → 便签」；合并后变成普通便签。应用打开时也可在「收集 → 对话导入」看到外部对话卡。

CORS：允许跨源、`Authorization`/`Content-Type` 请求头与 `Access-Control-Allow-Private-Network: true`；OPTIONS 预检不需要令牌。

### 用 curl 测试

```powershell
curl.exe http://127.0.0.1:4177/api/health
curl.exe "http://127.0.0.1:4177/api/search?q=矩阵"
curl.exe -X POST http://127.0.0.1:4177/api/inbox -H "Content-Type: application/json" -d '{"type":"note","text":"来自命令行的测试便签","tag":"命令行"}'
```

设置了 `KNO_API_TOKEN` 后，在请求头加 `-H "Authorization: Bearer <令牌>"`。

## 三、浏览器扩展与手机快记

- 浏览器扩展见 `../browser-extension/README.md`：在 Chrome/Edge 开发者模式“加载已解压的扩展”，选择 `browser-extension/` 目录；先在插件弹窗中填本地 API 地址 `http://127.0.0.1:4177` 与可选令牌。
- 手机快记 PWA 见 `../pwa-mobile/README.md`：手机与电脑同一 Wi-Fi；电脑用 `start-local-api-lan.cmd` 开带令牌的局域网 API；手机 PWA 设置电脑地址与令牌。**PWA 的安装/离线/系统分享需要 HTTPS 或 localhost**，纯 `http://192.168.x.x` 只能手动用浏览器打开。

## 四、隐私与常见问题

- 不要把 `kno_os.db`、`files/` 或个人备份提交到 Git / 发给不可信的一方；MCP/API 直接读写该库，没有额外账号隔离。
- 电脑上同时只有知工桌面进程和这些 Node 工具时，SQLite `busy_timeout` 为 5 秒；请保持桌面知工打开以合并外部便签与审批补丁。
- 端口被占用可改 `KNO_PORT`（同时修改扩展/PWA 中填写的地址）。
- 本机 Node 版本低于 22.13 会没有 `node:sqlite`；请升级 Node（推荐 24）。
