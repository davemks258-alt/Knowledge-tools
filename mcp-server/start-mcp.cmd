@echo off
setlocal
rem KNO-OS MCP stdio launcher. stdout is reserved for JSON-RPC; diagnostics go to stderr.
set "NODE_EXE="
if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" set "NODE_EXE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if not defined NODE_EXE for /f "delims=" %%I in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%I"
if not defined NODE_EXE (
  echo [KNO-OS MCP] 未找到 Node.js 22.13+。请安装 Node 24，或把本机 DSH 的 node.exe 加入 PATH。 1>&2
  exit /b 1
)
"%NODE_EXE%" "%~dp0index.mjs" %*
