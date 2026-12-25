# 发布与更新说明

应用内更新读取公开仓库的 GitHub latest Release（版本号、说明、附件链接），只提供“检查更新 / 打开下载页”，不会自动安装。

## v1.0.0 发布附件

- `KNO-OS-Setup-1.0.0.exe`：Windows 安装包。
- `KNO-OS-Voice-Whisper-Small-1.0.0-win-x64.zip`：可选离线 Whisper 语音包。
- `kno-voice-pack.json`：语音包官方下载目录（应用内默认地址指向本 Release 的该文件）。

语音包内包含 `manifest.json`、whisper.cpp Windows x64 可执行文件与依赖 DLL、`ggml-small-q5_1.bin` 与 MIT 许可证。语音包为独立下载，不包含在主安装程序内。

## 本地构建

```bash
pnpm install
pnpm run typecheck
pnpm run build
pnpm run tauri build -- --bundles nsis
```

安装包默认更新仓库通过环境变量 `VITE_UPDATE_REPO` 在构建时写入。发布前确认 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`Cargo.lock`、MCP/API、浏览器扩展与 PWA 的版本号一致。

## 注意

- 主安装程序不内置模型、不内置 API Key。
- 语音包体积较大，作为 Release 附件单独上传。
- 上传前不要提交 `node_modules`、构建目录、数据库、日志或任何本地用户数据。
