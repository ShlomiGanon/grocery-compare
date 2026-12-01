@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
title Grocery Compare - stop
echo ============================================================
echo  Stopping Grocery Compare (only the processes on its ports)
echo ============================================================

set "API_PORT=4000"
set "WEB_PORT=3000"
if not exist ".env" goto ports_read
for /f "usebackq eol=# tokens=1,* delims==" %%a in (".env") do (
  if /i "%%a"=="PORT" set "API_PORT=%%b"
  if /i "%%a"=="WEB_PORT" set "WEB_PORT=%%b"
)
:ports_read
for /f "tokens=1" %%p in ("!API_PORT!") do set "API_PORT=%%p"
for /f "tokens=1" %%p in ("!WEB_PORT!") do set "WEB_PORT=%%p"

rem stops the listeners on both ports and the serve.cmd launcher chain above them (no other node process is touched)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop-ports.ps1" -ApiPort !API_PORT! -WebPort !WEB_PORT!

rem fallback: close any leftover server window by its exact title
taskkill /F /T /FI "WINDOWTITLE eq Grocery API*" >nul 2>&1
taskkill /F /T /FI "WINDOWTITLE eq Grocery Web*" >nul 2>&1

echo.
echo Done.
if defined NO_PAUSE exit /b 0
pause
exit /b 0
