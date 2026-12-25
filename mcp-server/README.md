# KNO-OS MCP Server 与本地只读 API

`index.mjs` 是 MCP Server（服务名 `kno-os`），`local-api.mjs` 是只读本地 HTTP API。

## 读取层

- 总库：`%APPDATA%\com.knoos.desktop\kno_os.db`
- 知识网文件：`%APPDATA%\com.knoos.desktop\maps\<mapId>.db`
- 环境变量 `KNO_DB_PATH` 可指定总库位置；每片知识网按相对位置读取。
- 每次查询短暂打开对应文件并立即关闭，兼容多知识网文件布局与旧单库布局。

## 启动

```bash
node mcp-server/index.mjs
node mcp-server/local-api.mjs
```

使用 Node.js 20+ 与内置 `node:sqlite`。MCP 客户端按自己的配置方式填写 `command`（Node 可执行文件路径）与 `args`（`index.mjs` 的绝对路径），需要时设置 `KNO_DB_PATH`。

主要 MCP 工具：`search_knowledge`、`get_node_evidence`、`list_due_reviews`、`propose_graph_patch`。本地 API 提供 `/api/health` 与 `/api/search` 等只读接口。

容器分组、图片卡等视觉对象不进入学习节点列表；MCP/API 只返回真实学习节点、自测题、证据与复习排期。
