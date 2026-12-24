@echo off
setlocal
chcp 65001 >nul
where node >nul 2>nul
if errorlevel 1 (
  echo [KNO-OS API] Node.js 22.13+ is required. Install Node and make sure it is on PATH. 1>&2
  exit /b 1
)
echo.
echo   KNO-OS local HTTP inbox API - default http://127.0.0.1:4177 (loopback only)
echo   For LAN use run start-local-api-lan.cmd (it sets KNO_HOST=0.0.0.0 and requires KNO_API_TOKEN).
echo   Keep this window open; press Ctrl+C to stop.
echo.
node "%~dp0local-api.mjs" %*
