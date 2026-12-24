@echo off
setlocal
chcp 65001 >nul
rem Open the inbox API to the LAN with a required access token.
set "KNO_HOST=0.0.0.0"
if "%KNO_API_TOKEN%"=="" (
  set /p "KNO_API_TOKEN=请先设定一个局域网访问令牌（至少 16 位，自己记住；手机/插件要填同一个）: "
)
if "%KNO_API_TOKEN%"=="" (
  echo [KNO-OS API] 没有设置访问令牌，已取消。局域网开放必须有令牌。 1>&2
  exit /b 1
)
call "%~dp0start-local-api.cmd"
