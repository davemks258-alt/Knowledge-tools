@echo off
setlocal
chcp 65001 >nul
set "NODE_EXE="
if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" set "NODE_EXE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if not defined NODE_EXE for /f "delims=" %%I in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%I"
if not defined NODE_EXE (
  echo [KNO-OS API] 未找到 Node.js 22.13+。请安装 Node 24，或把本机 DSH 的 node.exe 加入 PATH。 1>&2
  exit /b 1
)
echo.
echo   知工 KNO-OS 本地 HTTP 收件箱 API
echo   默认只监听 http://127.0.0.1:4177 （仅本机浏览器插件可访问）
echo   手机局域网访问请改用 start-local-api-lan.cmd ，或自行设置 KNO_HOST / KNO_API_TOKEN 后运行本脚本。
echo   保持这个窗口开着；按 Ctrl+C 停止。
echo.
"%NODE_EXE%" "%~dp0local-api.mjs" %*
