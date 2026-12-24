@echo off
setlocal
rem KNO-OS MCP stdio launcher. stdout is reserved for JSON-RPC; diagnostics go to stderr.
where node >nul 2>nul
if errorlevel 1 (
  echo [KNO-OS MCP] Node.js 22.13+ is required. Install Node and make sure it is on PATH. 1>&2
  exit /b 1
)
node "%~dp0index.mjs" %*
