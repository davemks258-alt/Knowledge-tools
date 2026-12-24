# 知工 · KNO-OS

一个 Windows 本机优先（local-first）的个人学习与知识管理桌面应用：把阅读、摘录、知识图、专注待办、间隔复习、AI 学伴和复盘放进一个工作台。学习数据默认只保存在你自己的电脑上。

当前版本：**0.8.1**  
发行版下载：[Releases · 最新版](https://github.com/davemks258-alt/Knowledge-tools/releases/latest)

![全新空白起点](docs/screenshots/0.8-blank-start.png)
![完整番茄钟](docs/screenshots/0.7-focus.png)
![今日复习：新增自测题与复习排期](docs/screenshots/0.8.1-review-schedule.png)

## 它有什么

- **中枢**：今日专注、摘录、知识掌握度、便利签四张可点击指标卡；快速番茄钟；今日待办；每日复盘；新用户空白起点引导。
- **番茄钟**：待办清单（任务名、标签、预计轮数、单次时长、优先级、关联知识节点）、专注/正计时/短休/长休、圆形计时、一句话收获、日历与时间轴、数据统计热力图、提示音/切屏/每日提醒设置。
- **收集**：便利签、摘录卡（原文+转述+出处+关联节点）、AI 对话导入/解析、回收站；右下角 `+` / 快捷键 `N` 可选新建便利签或摘录卡。
- **知识图**：可编辑有向图（拖拽布局、前置依赖、相关虚线、防成环、自动解锁）、费曼总结、出处证据、自测题、三重验证掌握与间隔复习；前置/相关连线可显式增删。相关虚线管理集中在顶部「相关虚线」栏。
- **资料**：PDF / EPUB / TXT / MD 阅读器、划词摘录、涂鸦与回跳、B 站 / YouTube 网课链接与时间戳。需要先选择本地文件或添加视频链接，资料不会自动下载。
- **AI 学伴**：主题资料集、可编辑 Prompt 模板、Token 预估与真实用量统计、多服务商 OpenAI 兼容接口（由本机 Rust 侧转发，API Key 只保存在本机）。可把回答存成对话卡、便签或导入自测题；不配置 Key 也可复制上下文给外部 AI。
- **复盘与疑惑**：日/周复盘、历史编辑；疑惑清单、写答案、挂到知识图、复制苏格拉底式提问。
- **成就周报 / 补丁 Diff**：全量 events 聚合的周报与徽章；外部 Agent（MCP）提交的知识图补丁**只能进待审批队列**，在应用里预览并批准后才写入，拒绝不改图。
- **导入导出**：V2 JSON 无损迁移（原始 JSON 归档）、本机 JSON 备份、Obsidian Markdown 合集导出。
- **可选外部工具**：本地 MCP stdio Server、本地 HTTP 收件箱 API、Chrome/Edge 抓取扩展、手机快记 PWA（见各自 README）。

## 全新安装与数据

- **全新安装是空白知识库**：只带默认主题和偏好，不预置任何节点、便签、摘录、待办、复盘、疑惑、专注记录、书、网课或对话；中枢显示「全新空白起点」引导，可自行新建，也可在个人中心或引导卡里选择「载入示例数据」。
- **已有用户升级不会清空数据**：只要 `%APPDATA%\com.knoos.desktop\kno_os.db` 存在，应用继续读取旧数据库。数据库表结构从 0.5.0 到 0.8.0 没有变化。
- 数据目录：`%APPDATA%\com.knoos.desktop\`（Windows）；数据库 `kno_os.db`；外置电子书原件 `files\<sha256>`。应用不会把学习数据上传到任何 KNO-OS 服务器。
- AI API Key 保存在本机 SQLite 的 `settings.ai_config`（**明文**，尚未接入系统钥匙串）；在共享电脑上请注意，导出/分享数据库前请清除 Key。MCP Server 与本地 API 不读取 AI Key。
- 请勿把 `kno_os.db`、`files/`、个人备份或 API Key 上传到公开仓库、Issue 或第三方服务。

## v0.8.1 更新：确认框全主题适配 + 今日复习可新增/编辑/排期

- **确认框真正跟随四套主题**：危险确认（删除/覆盖/重置等）的图标、顶边、说明左边框、按钮、小标题统一使用当前主题的危险强调色（构成主义红、像素暖砖、星图玫红、纸感赭红），遮罩/圆角/阴影/模糊/图标圆度也随主题变化；默认确认使用主题品牌色。Esc、默认焦点在取消、点遮罩取消的行为不变。
- **今日复习可以手动新增、编辑、删除题目并管理复习排期**：
  - 顶部「新增自测题」：选择知识节点，填写问题和参考答案，设置下次复习日期（日期选择器，或今天/明天/3 天后/7 天后/14 天后快捷按钮）。
  - 到期题卡上有「编辑 / 改期」「删除」；「全部题目与复习排期」按日期从早到晚列出所有题目（未到期、今天到期、已逾期、未排期）及通过状态/当前间隔，每行都可以编辑/改期。
  - 待复习但没有自测题的节点新增「手动出题」，同时保留「去 AI 工作台自动出题」。
  - **排到未来日期的题目不会提前出现在今日队列**（即使尚未通过）；到了排期当天才出现。旧数据中已通过但没有下次日期的题仍按原行为出现在今日队列。
  - 答对的间隔仍按 1 → 3 → 7 → 14 … 最长 60 天自动延长，答错仍排回今天；手动改期不改已通过状态、XP 或答题记录。
- **兼容性**：0.8.1 不改变数据库表结构、不新增迁移或设置项；原有知识库、自测题、待办、摘录等数据完全保留。更新只涉及确认框样式、今日复习交互、日期辅助函数与 store 的题目更新/排期方法。
- 版本号统一为 0.8.1；截图见 `docs/screenshots/0.8.1-review-add.png`、`0.8.1-review-schedule.png`、`0.8.1-confirm-pixel.png`、`0.8.1-confirm-starmap.png`。

## 更新与安装说明（0.8.0 起）

- **应用更新检查**：个人中心 →「应用更新」。**0.8.0 发行安装包已内置默认更新仓库 `davemks258-alt/Knowledge-tools`**；打开更新页时输入框已经自动填好，直接点「检查更新」即可，不需要手填。检查会读取该仓库最新的公开 Release，显示新版本号、说明、附件与下载按钮。
  - **只检查并打开 GitHub 发布页/下载链接，不会在后台自动下载、运行或安装安装包，也不会改你的数据。**
  - 只支持公开仓库；GitHub 匿名 API 限制约 60 次/小时/IP。遇到 404/403/429 或网络问题会给出中文错误与「打开 GitHub Releases 页面」兜底。
  - 也可以在输入框改填其他公开仓库 `owner/repo`（或粘贴 `https://github.com/owner/repo`）；点「检查更新」会把它保存在本机 `prefs.updateRepo`，下次以保存值为准。要恢复本项目的默认仓库，填回 `davemks258-alt/Knowledge-tools` 即可。
  - 发布者/源码构建：更新页默认值来自构建时环境变量 `VITE_UPDATE_REPO=owner/repo`；本项目源码不设置该变量时默认值为空，当前 0.8.0 发行安装包是用 `VITE_UPDATE_REPO=davemks258-alt/Knowledge-tools` 构建的。换仓库或发新版时按 `RELEASE.md` 重新设置后构建即可。
- 更完整的发布与更新说明见 [RELEASE.md](RELEASE.md)。

## 从源码运行 / 开发

环境：

- Node.js **22.13+**（推荐 24；桌面版构建用 Node 20+ 即可，但 MCP/本地 API 需要 `node:sqlite` 的 22.13+）。
- pnpm、Rust 稳定版和 Tauri 2 的 Windows 构建依赖（Windows 上需要 C 链接工具；本仓库不包含任何本机工具链缓存）。
- Windows 10/11 x64 为当前主要验证平台。

```powershell
pnpm install
pnpm run dev        # 仅 Vite 浏览器预览（界面/localStorage，不读写 SQLite）
pnpm run build      # tsc -b && vite build
pnpm run typecheck
pnpm exec tauri dev # 桌面版（SQLite、文件读写、AI Rust 代理、更新检查）
pnpm exec tauri build --bundles nsis --ci
```

- 打包产物在 `src-tauri/target/release/bundle/nsis/`。
- 首次构建需要下载 Rust crates / NSIS 工具，具体取决于网络与本机环境。
- 浏览器预览只适合看界面：资料阅读/网课、SQLite、AI 调用、V2 迁移、更新检查的 Rust 通道只在桌面版生效（更新检查在浏览器预览会退化为 fetch，可能受 CORS 限制）。
- 从源码构建并分发时，请在 `RELEASE.md` 查看如何设置更新仓库和发布 GitHub Release。

## 可选外部工具

- **MCP Server / 本地 HTTP API**：见 [mcp-server/README.md](mcp-server/README.md)。MCP 只读查询 + 把补丁提案写入待审批队列；本地 API 用于浏览器扩展与手机快记，默认只监听 `127.0.0.1:4177`，开放局域网必须设置 `KNO_API_TOKEN`。Node 22.13+ 运行，不需要 `npm install`。
- **浏览器抓取扩展**（Chrome/Edge MV3）：见 [browser-extension/README.md](browser-extension/README.md)。开发者模式加载本目录后可在 ChatGPT/Gemini/Claude/DeepSeek 对话页抓取；各站点页面结构改版可能需调整 `extract.js`。这是实验性功能，请只在你自己有权保存的对话上使用。
- **手机快记 PWA**：见 [pwa-mobile/README.md](pwa-mobile/README.md)。它只是「手机快记」，不是完整手机版。需 HTTPS 或 localhost 才能安装 PWA/离线 Service Worker/系统分享；局域网纯 HTTP 只能手动用浏览器打开。完整 Android APK 尚不在本仓库范围内。

## 安全与边界

- 本地 API 在可信局域网使用令牌（≥16 位）；**不要暴露到公网**；令牌与内容走明文 HTTP，公共 Wi-Fi 请勿开启。
- MCP 提案必须由你在「个人中心 → 补丁 Diff」中预览并批准；`queued:true` 不等于已写入知识图。对来源不明的 MCP 客户端/数据库路径保持警惕。
- 外部打开的链接只允许 `https://github.com/...`；更新界面不会自动执行下载的安装包。
- 对真实登录第三方 AI 服务、真实手机、真实 Claude Desktop/Cherry Studio、真实浏览器工具栏的测试在不同环境中可能有差异；首次使用相关功能请自行确认。项目不提供任何 AI 服务额度或 API Key。

## 目录结构

```text
src/                 React 前端（pages / components / store / db / lib / styles）
src-tauri/           Tauri 2 + Rust + SQLite 迁移/命令
mcp-server/          本地 MCP stdio Server 与 HTTP 收件箱 API
browser-extension/   Chrome/Edge MV3 抓取扩展
pwa-mobile/          手机快记 PWA
docs/screenshots/    界面截图
CHANGELOG.md         版本变更记录
RELEASE.md           GitHub Releases 发布与更新说明
```

## 版本与许可

- 版本记录见 [CHANGELOG.md](CHANGELOG.md)。
- 本仓库当前**没有附带开源许可证文件**；如无 LICENSE，默认保留所有权利。是否采用 MIT、Apache-2.0 等许可证由仓库所有者决定。
