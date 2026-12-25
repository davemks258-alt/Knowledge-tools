# 发布与更新说明（GitHub Releases）

本项目的应用内更新是 **手动检查 + 打开 GitHub Releases / 下载链接** 模式：

- 应用只读取公开仓库的 latest Release（版本号、说明、附件链接）；
- 点击下载按钮只是用系统默认浏览器打开 GitHub 上的安装包链接；
- **不自动下载、不自动运行安装包、不静默安装、不需要签名私钥、不需要 GitHub Token**；
- 下载后由用户自己运行安装包。安装会覆盖程序文件，但不会清空 `%APPDATA%\com.knoos.desktop` 里的学习数据库。

> 当前 0.10.0 **发行安装包已内置默认更新仓库 `davemks258-alt/Knowledge-tools`**（构建时通过 `VITE_UPDATE_REPO` 写入）。打开「个人中心 → 应用更新」时输入框已自动填好该仓库，直接点「检查更新」即可，不需要手填；用户仍可改成其他公开仓库（保存过 `prefs.updateRepo` 时以保存值为准）。源码在不设置该环境变量构建时默认值为空。

## 一、准备公开 GitHub 仓库

1. 在 GitHub 新建 **Public** 仓库，名称如 `kno-os`（本项目当前仓库：`davemks258-alt/Knowledge-tools`），不要勾选自动生成 README/.gitignore/License（本地已有这些文件）。
2. 将经过脱敏、不含数据库/API Key 的干净源码上传（可把脱敏后的工程原件用 GitHub Desktop 添加本地仓库后 Publish）。
3. **不要上传**：`kno_os.db*`、`files/`、真实 `%APPDATA%\com.knoos.desktop` 备份、任何 API Key、`node_modules/`、`dist/`、`src-tauri/target/`、安装包 `.exe`（安装包应放到 GitHub Releases 作为附件，而不是提交进源码）。
4. 仓库必须是公开的；应用没有登录 GitHub，私有仓库会得到 404。

## 二、构建 Windows 安装包

环境要求：Node.js 22.13+（支持 `node:sqlite` 才能用 MCP/本地 API；只运行桌面版建议 Node 20+）、Rust 稳定版、Tauri 2 的 Windows 打包环境、Windows 上的 C 链接工具（MSVC 或 MinGW）。常规命令（在项目根目录）：

```powershell
pnpm install
pnpm run build
pnpm exec tauri build --bundles nsis
```

产物在 `src-tauri/target/release/bundle/nsis/`，形如 `KNO-OS_0.10.0_x64-setup.exe`。

### 把更新仓库固化为默认值（推荐在仓库建好后做一次）

`src/lib/update.ts` 会优先读取构建时的 `VITE_UPDATE_REPO` 作为更新页默认值（用户电脑填过 `prefs.updateRepo` 时以用户保存的为准）：

```powershell
$env:VITE_UPDATE_REPO = 'yourname/kno-os'   # 替换成你的 GitHub 用户名/仓库名
pnpm run build
pnpm exec tauri build --bundles nsis
```

这样其他用户打开安装包就自带默认仓库，不需要手动填写。当前 0.10.0 发行安装包就是用 `$env:VITE_UPDATE_REPO = 'davemks258-alt/Knowledge-tools'` 构建的，所以更新页默认已预填该仓库。以后换仓库或发新版时，把上面的示例换成你的 `owner/repo` 后重新构建即可。

## 三、发布一个 GitHub Release

1. 在 GitHub 仓库页面 → **Releases → Draft a new release**。
2. **Tag** 用 `vX.Y.Z` 形式，例如 `v0.8.0`。应用从 `tag_name` 中提取数字版本（`v0.8.0`、`0.9.1` 等），与安装包里 `package.json` 的版本比较（按 major/minor/patch 数字比较）。建议同时把 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 的版本改成同一个号。
3. **标题 / 说明**：标题和正文会显示在应用的「更新说明」里；请写清楚本版新增、修复、注意事项。
4. 上传附件：
   - Windows 安装包（`.exe`，NSIS）——应用优先选择名字里同时含 `setup` 与 `x64`/`amd64` 的 `.exe` 作为“下载安装包”按钮，其次任意 `.exe`，再其次 `.msi`；
   - 可附带 `SHA256SUMS.txt` / `安装说明.txt` 等（应用会在“发布页附件”列出全部附件）。
5. 勾选 **Set as the latest release**（不要勾选 prerelease；预发布版本不会成为 latest）。
6. 点击 Publish release。
7. 验证：在旧版应用的「个人中心 → 应用更新」点「检查更新」，应显示新版本号、发布时间、更新说明与下载按钮；在已是最新版的安装中应显示「已是最新版本」。

> 先发布一个旧版（如 v0.8.0），再发布新版（如 v0.8.1）即可实际测试“从旧版检查到新版”的完整流程。无需签名文件、无需 `latest.json`；GitHub 的 `/releases/latest` API 本身就是更新源。

## 四、更新仓库的填写规则与安全

- 只支持公开仓库的 `owner/repo`；也接受粘贴 `https://github.com/owner/repo`（会在应用内截成 `owner/repo`）。
- GitHub 匿名 API 限额约 60 次/IP/小时；触发 403/429 时应用会提示，并给「打开 GitHub Releases 页面」兜底按钮。
- 只打开 `https://github.com/...` 链接；Rust 的 `open_external_link` 会拒绝其它协议和字符集，应用不会自动运行任何下载的 `.exe`。
- 应用不保存 GitHub Token、不保存更新说明/附件到数据库；只会把填写的仓库名保存在电脑 `prefs.updateRepo`。
- 升级前建议用户在「个人中心 → 数据与备份」导出 JSON 备份。安装包升级不会主动删除 `kno_os.db` 或清空数据。
- **0.10.0 升级**：第一次启动会先备份到 `backups/pre-0.10.0-<时间戳>/`，再生成 `backups/pre-multi-map-<时间戳>/` 并把旧节点拆到 `maps/<id>.db`；旧单库布局仍可回退。迁移核对节点/自测题/连线/evidence 引用数量后清理总库旧节点行；共享数据留在总库。恢复示例/导入 JSON/V2 前也会自动备份。

## 五、干净安装的含义

- 全新安装（没有旧 `kno_os.db`）时会创建**空白知识库**：只有默认主题/偏好，没有预置节点、便签、摘录、待办、复盘、疑惑、专注记录、书、网课或对话；中枢显示新用户引导，可自行新建，也可在个人中心或引导卡里选择「载入示例数据」。
- 已有用户升级时不会重置数据：只要 `%APPDATA%\com.knoos.desktop\kno_os.db` 存在就会被继续读取。
- 安装包是未签名的 NSIS 安装包，Windows 可能提示未知发布者，请让下载页提供 SHA-256 校验值。
- 本发布版不包含自动签名更新；若以后需要“应用内一键下载并校验签名后自动安装”，应另做一轮：接入 Tauri Updater 插件、生成并离线保管签名私钥、发布 `latest.json` 与签名文件。当前版本的“检查更新 + 打开 GitHub 下载页”可独立使用。

## 六、常见问题

- **检查失败：找不到这个公开仓库，或它还没有发布 Release（404）** → 检查仓库是否公开、拼写是否正确，以及是否已经 Publish 一个 Release。
- **GitHub API 暂时限流（403/429）** → 等一会儿再试，或直接点「打开 GitHub Releases 页面」下载。
- **无法连接 GitHub** → 检查网络/代理，或手动打开 `https://github.com/owner/repo/releases`。
- **发现新版本但下载按钮是 .msi 或其它附件** → 应用会自动选一个主安装包，并在“发布页附件”列出全部文件；也可以点「打开 GitHub 发布页」自己选正确的 Windows x64 安装包。
- **给别人的安装包不想带默认仓库** → 不要在构建环境里设置 `VITE_UPDATE_REPO`；这样更新页会默认空白，用户/发行说明里告知仓库 `owner/repo` 即可，或确认仓库后再重新构建并固化默认值。当前正式 0.10.0 发行包选择内置 `davemks258-alt/Knowledge-tools`。
