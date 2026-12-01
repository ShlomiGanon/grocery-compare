@echo off
rem Runs one dev server in THIS window (live output, also teed to logs\*.log). Started by run.bat.
setlocal EnableExtensions
cd /d "%~dp0.."
if /i "%~1"=="api" goto api
if /i "%~1"=="web" goto web
echo Unknown server "%~1"
pause
exit /b 2

:api
title Grocery API
set "PORT=%API_PORT%"
echo [Grocery API] starting on port %API_PORT% - live output below
echo.
call pnpm --filter @grocery/api dev 2>&1 | node scripts\tee.mjs logs\api.log
goto stopped

:web
title Grocery Web
set "PORT=%WEB_PORT%"
echo [Grocery Web] starting on port %WEB_PORT% - live output below
echo.
call pnpm --filter @grocery/web dev 2>&1 | node scripts\tee.mjs logs\web.log
goto stopped

:stopped
echo.
echo ============================================================
echo  The %~1 server has stopped. The output above shows why.
echo  Use run.bat to start again, stop.bat to stop everything.
echo ============================================================
pause
