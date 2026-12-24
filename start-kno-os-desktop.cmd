@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
where pnpm >nul 2>nul
if errorlevel 1 (
  echo pnpm is required. install: npm install -g pnpm
  pause
  exit /b 1
)
echo Starting KNO-OS desktop dev...
echo Frontend uses http://127.0.0.1:5173/ ; Tauri uses SQLite.
echo Prerequisites: Node 20+ (Node 22.13+ recommended), Rust stable, Tauri prerequisites on Windows.
echo If dependency folders are missing run: pnpm install
call pnpm exec tauri dev
pause
