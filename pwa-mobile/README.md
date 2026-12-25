# 知工 · 手机快记 PWA（M4，0.6.0）

纯静态离线小应用，无构建依赖：`index.html` + `manifest.json` + `sw.js` + `icons/`。

## 功能

- **没网也能记**：内容先进入手机浏览器 `localStorage` 的离线队列；关闭页面/断网都不丢，草稿自动保存。
- **连上局域网自动同步**：在「同步设置」里填电脑 API 地址和访问令牌后，保存新内容会自动尝试同步；联网（`online` 事件）、重新打开页面、以及队列非空时每 20 秒都会自动重试；也可以点「立即同步到电脑知工」。
- **幂等重试**：每条快记生成唯一 `id`（`nt_...`）；只有服务器 2xx 才从队列移除，网络中断/超时重试不会写出重复笔记。电脑端 `local-api.mjs` 也会对重复 id 返回 `duplicate:true`。
- **系统「分享到」**：`manifest.share_target` 接收 `?title=&text=&url=`，打开页面后自动存入离线队列（并自动尝试同步），然后把地址栏里的分享参数清掉，避免刷新重复入队。
- **安全渲染**：队列列表只用 `textContent` / DOM 节点显示，不使用 `innerHTML`，内容中即使有 HTML/脚本也不会执行。
- **Service Worker**：只缓存同源静态应用壳；导航网络优先、离线回退 `index.html`；不拦截/缓存任何跨源 API 请求；升级时清掉旧缓存。

## 怎么用

1. 电脑端启动 `mcp-server/start-local-api-lan.cmd`，按提示设置一个访问令牌（至少 16 位）。确认防火墙放行“专用网络”，用 `ipconfig` 看电脑 IP（如 `192.168.1.10`）。
2. 把这个 `pwa-mobile` 文件夹通过**局域网 HTTPS 或 localhost** 提供服务。例如在电脑上先做端口转发只在电脑本地开一个临时静态服务：`python -m http.server 4180 --bind 127.0.0.1 --directory pwa-mobile`，电脑访问 `http://127.0.0.1:4180/` 可用。手机要安装 PWA / 使用 Service Worker / 分享目标时，**浏览器要求安全上下文（HTTPS 或 localhost）**：`http://192.168.x.x:4180` 是普通 HTTP，安卓 Chrome 通常不会注册 Service Worker，也不能“安装应用”。要在手机上真正装成 PWA，请用可信 HTTPS 托管（如 Caddy/反代/Cloudflare Tunnel）
   - 只做「先打开网页手动记」的临时测试则 http 也行，但离线壳/安装/分享目标会不可用，这是浏览器限制，不是应用逻辑错误。
3. 手机打开页面 → 展开「同步设置」→ API 地址填 `http://电脑IP:4177`（或你在电脑上反代后的 HTTPS 地址），令牌填电脑端设置的同一个 → 点「存入离线队列」或直接记内容保存。
4. 电脑上的知工开着时，`local-api` 写入的便签会被 App 约 3 秒内自动同步进「收集 → 便签」；如果知工没开，数据也已经在 SQLite，等下次打开就会出现。

> 家庭 Wi-Fi 才开放局域网 API；不要在公共网络开放。HTTP 局域网传输时令牌不是加密的；需要更稳妥可用 Tailscale/WireGuard 或 HTTPS 反代。手机端令牌只保存在本机浏览器 `localStorage`，清站点数据即可清除。

## 本机测试

可以用任意静态服务器（Node 24 的 DSH 路径或 Python 自带）启动后，用 Chrome/Edge 无头模式或真机访问。静态页没有构建步骤。

> 注意：`pwa-mobile` 的跨源 API 请求带 `Authorization` 时会触发预检；`local-api.mjs` 的 `OPTIONS`（无需令牌）已返回 CORS 头以及 `Access-Control-Allow-Private-Network: true`。如果 PWA 用 HTTPS、API 用 HTTP 局域网 IP，浏览器会拦截混合内容（Mixed Content），这种部署请给 API 套 HTTPS 反代，或改用 Tailscale HTTPS 地址。
