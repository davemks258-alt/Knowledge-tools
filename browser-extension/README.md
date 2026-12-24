# 知工 · AI 对话采集浏览器扩展（Chrome / Edge，MV3，0.6.0）

`browser-extension/` 是一个纯静态的 Manifest V3 扩展，**不需要构建、不依赖任何第三方库**。

## 功能

- 一键抓取当前 ChatGPT / Gemini / Claude / DeepSeek 聊天页面的对话，输出干净的「我：… / AI：…」Markdown。
- 三个出口：
  1. **复制 MD**：写入剪贴板，可手动粘贴到知工「收集 → 对话导入」或任何地方；
  2. **下载 .md**：保存为 Markdown 文件；
  3. **推送到知工**：POST 到本机 `mcp-server/local-api.mjs`（默认 `http://127.0.0.1:4177`），出现在知工「收集 → 对话导入」。可填本机 API 的访问令牌（`KNO_API_TOKEN`，仅当你给本机 API 设了令牌时）。
- 支持重复推送幂等：同一条抓取结果带同一个 `id`，重复点「推送到知工」不会产生重复对话卡；修改内容后重新抓取/编辑会生成新 id。
- 只有点击扩展图标后的主动抓取才读取当前页面（`activeTab` 权限）；**不后台监控、不收集统计、不发往任何第三方服务器**。抓取内容只在本扩展弹窗和本机 API 之间流转。

## 安装（开发者模式加载未打包扩展）

**Chrome：**
1. 地址栏打开 `chrome://extensions`；
2. 打开右上角「开发者模式」；
3. 点「加载已解压的扩展程序」，选择本目录 `kno-os-b\browser-extension`；
4. 建议把「知工 KNO-OS · AI 对话采集」固定到工具栏。

**Edge：**
1. 打开 `edge://extensions`；
2. 打开左下角「开发人员模式」；
3. 点「加载解压缩的扩展」，选择 `kno-os-b\browser-extension`。

如果提示清单错误：请确认 `manifest.json` 完整、没有手动加上 `:4177` 这类端口（Chrome 的 host 权限 pattern 不允许写端口；本项目已使用 `http://127.0.0.1/*` 覆盖任意端口）。

## 使用

1. 电脑上先启动知工本地 API：双击 `kno-os-b\mcp-server\start-local-api.cmd`，保持黑窗口开着。
   - 默认只监听本机 `127.0.0.1:4177`，浏览器扩展在同一台电脑上可直接推送，无需令牌。
   - 如果你给本机 API 设了 `KNO_API_TOKEN`，在扩展底部「访问令牌」填同一个，改地址/令牌会自动保存到扩展本地存储。
2. 在 Chrome/Edge 打开任意一个 AI 聊天页面（ChatGPT / Gemini / Claude / DeepSeek），等对话显示出来。
3. 点工具栏的知工扩展图标 →「抓取当前页」。
4. 检查/微调标题和 Markdown 内容 →「复制 MD」「下载 .md」或「推送到知工」。
5. 回到知工桌面版 →「收集 → 对话导入」，即可看到刚推送的对话卡（如果当时没在收集页，稍候或切过去就会读取 SQLite）。

## 抓取规则（`extract.js`）

- **ChatGPT**：读取 `[data-message-author-role]` 消息元素，`user` → 我，其余 → AI。
- **Gemini**：读取 `<user-query>` / `<model-response>` 元素，按标签分角色。
- **Claude**：读取 `[data-testid="user-message"]`、`[data-testid="assistant-message"]`、`.font-claude-message`，自动取最内层避免重复。
- **DeepSeek**：读取 `.ds-message` 元素；没有明确角色属性时按出现顺序在「我 / AI」之间交替（DeepSeek 的 CSS 哈希类名经常变）。找不到 `.ds-message` 时退回读取 `.ds-markdown` 的 AI 回答。
- **其他页面 / 选择器失效时**：优先使用鼠标选中的文字；没有选区则取 `main`（或 body）的前 12000 字作为一条「AI」内容，**不会留空骗你**，但可能包含页面杂项，建议先手动选中需要的内容再抓。
- 清理规则：压缩连续空行、去掉行尾空格、去掉相邻重复块（防止外层容器和内部 `.markdown` 重复抓取）。

### 已知限制（务必看）

- 这些网站的 DOM 由各平台随时改版，本扩展的站点选择器只经过本地合成页面测试（没有登录真实账号自动化测试）。若某平台改版后抓取不干净：先用鼠标选中需要的内容再点「抓取当前页」，会走选区兜底；或者把问题反馈给开发者更新 `extract.js`。
- 只支持 Chrome / Edge（Manifest V3）；Firefox、Safari 未适配。
- 扩展的「推送到知工」默认只连本机 `127.0.0.1` / `localhost`（`host_permissions` 没有放开任意网站，避免权限过大）。手机 PWA 走局域网 API，不走这个扩展。
- 抓取的是页面**当前渲染的文字**，Markdown 语法可能被渲染成纯文本；代码块里的缩进/换行以页面 `innerText` 为准，不一定保留原始 Markdown 源码。
- Chrome 的 `chrome.scripting.executeScript` 不能注入浏览器内置页面（`chrome://`、扩展商店等）；在普通 `http(s)` 页面和 AI 聊天页可用。

## 自测

- `node --check popup.js`、`node --check extract.js`、`node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8'))"`。
- `extract.js` 同时支持 CommonJS：`require('./extract.js').extractConversation` 可在模拟 DOM 的浏览器页面里调用做测试。
