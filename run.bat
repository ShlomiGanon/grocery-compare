@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
title Grocery Compare - launcher
echo ============================================================
echo  Grocery Compare launcher
echo ============================================================

rem ---------------- 1. prerequisites ----------------
where node >nul 2>&1
if errorlevel 1 goto no_node
for /f %%v in ('node -p "parseInt(process.versions.node)"') do set "NODE_MAJOR=%%v"
for /f %%v in ('node -v') do set "NODE_FULL=%%v"
if !NODE_MAJOR! LSS 20 goto old_node
echo [ok] Node.js !NODE_FULL!

where pnpm >nul 2>&1
if errorlevel 1 goto no_pnpm
for /f %%v in ('pnpm -v') do set "PNPM_FULL=%%v"
for /f "delims=." %%v in ("!PNPM_FULL!") do set "PNPM_MAJOR=%%v"
if !PNPM_MAJOR! LSS 9 goto old_pnpm
echo [ok] pnpm !PNPM_FULL!

rem ---------------- 2. dependencies ----------------
if exist "node_modules\" goto have_modules
echo [..] node_modules is missing - running pnpm install (first run only, may take a few minutes)
call pnpm install
if errorlevel 1 goto install_failed
:have_modules
echo [ok] dependencies installed

rem ---------------- 3. .env ----------------
if exist ".env" goto have_env
if not exist ".env.example" goto no_env_example
copy /y ".env.example" ".env" >nul
if errorlevel 1 goto env_copy_failed
echo [ok] .env was missing - created from .env.example
goto env_done
:have_env
echo [ok] .env found
:env_done

rem ---------------- 4. ports and paths from .env (with defaults) ----------------
set "API_PORT=4000"
set "WEB_PORT=3000"
set "DB_PATH=./data/grocery.db"
for /f "usebackq eol=# tokens=1,* delims==" %%a in (".env") do (
  if /i "%%a"=="PORT" set "API_PORT=%%b"
  if /i "%%a"=="WEB_PORT" set "WEB_PORT=%%b"
  if /i "%%a"=="DATABASE_PATH" set "DB_PATH=%%b"
)
for /f "tokens=1" %%p in ("!API_PORT!") do set "API_PORT=%%p"
for /f "tokens=1" %%p in ("!WEB_PORT!") do set "WEB_PORT=%%p"
for /f "tokens=1" %%p in ("!DB_PATH!") do set "DB_PATH=%%p"
echo [ok] API port !API_PORT!, web port !WEB_PORT!

netstat -ano | findstr /R /C:":!API_PORT! .*LISTENING" >nul
if not errorlevel 1 goto api_port_busy
netstat -ano | findstr /R /C:":!WEB_PORT! .*LISTENING" >nul
if not errorlevel 1 goto web_port_busy

rem ---------------- 5. database ----------------
set "DB_FILE=!DB_PATH:/=\!"
if /i "!DB_PATH!"==":memory:" goto db_done
if "!DB_FILE:~1,1!"==":" goto db_abs
set "DB_FILE=apps\api\!DB_FILE!"
:db_abs
if exist "!DB_FILE!" goto db_exists
echo [..] database file not found - creating it, running migrations and seeding
call pnpm db:setup
if errorlevel 1 goto db_failed
goto db_done
:db_exists
echo [ok] database file exists
:db_done

rem ---------------- 6. API first ----------------
set "NEXT_PUBLIC_API_URL=http://localhost:!API_PORT!"
set "CORS_ORIGINS=http://localhost:!WEB_PORT!,http://127.0.0.1:!WEB_PORT!"
echo [..] starting API in its own window: Grocery API
start "Grocery API" cmd /k scripts\serve.cmd api

set /a TRIES=0
:wait_api
call :probe "http://127.0.0.1:!API_PORT!/v1/health"
if defined PROBE_OK goto api_ready
set /a TRIES+=1
if !TRIES! GEQ 30 goto api_timeout
echo     waiting for the API ... [!TRIES!/30]
ping -n 3 127.0.0.1 >nul
goto wait_api
:api_ready
echo [ok] API is healthy: http://127.0.0.1:!API_PORT!/v1/health

rem ---------------- 7. then the web app ----------------
echo [..] starting web app in its own window: Grocery Web
start "Grocery Web" cmd /k scripts\serve.cmd web

set /a TRIES=0
:wait_web
call :probe "http://127.0.0.1:!WEB_PORT!/"
if defined PROBE_OK goto web_ready
set /a TRIES+=1
if !TRIES! GEQ 60 goto web_timeout
echo     waiting for the web app ... [!TRIES!/60]
ping -n 3 127.0.0.1 >nul
goto wait_web
:web_ready
echo [ok] web app is up: http://localhost:!WEB_PORT!
if defined NO_BROWSER goto skip_browser
start "" "http://localhost:!WEB_PORT!"
:skip_browser

echo.
echo ============================================================
echo  Everything is running.
echo    Web : http://localhost:!WEB_PORT!
echo    API : http://localhost:!API_PORT!   (docs: /docs)
echo  Live logs are in the "Grocery API" and "Grocery Web" windows
echo  (also saved under the logs folder). Run stop.bat to stop both.
echo ============================================================
if defined NO_PAUSE exit /b 0
pause
exit /b 0

rem ---------------- helpers ----------------
:probe
set "PROBE_OK="
where curl >nul 2>&1
if errorlevel 1 goto probe_ps
curl -fsS -o NUL --max-time 5 "%~1" >nul 2>&1
if not errorlevel 1 set "PROBE_OK=1"
goto :eof
:probe_ps
powershell -NoProfile -Command "try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 '%~1').StatusCode -lt 400 } catch { $false }" | findstr /i "True" >nul
if not errorlevel 1 set "PROBE_OK=1"
goto :eof

rem ---------------- failures (each prints what failed, then pauses) ----------------
:no_node
echo [ERROR] Node.js was not found on PATH.
echo         Required: Node.js 20 or newer. Download: https://nodejs.org
goto fail
:old_node
echo [ERROR] Node.js !NODE_FULL! is too old.
echo         Required: Node.js 20 or newer. Download: https://nodejs.org
goto fail
:no_pnpm
echo [ERROR] pnpm was not found on PATH.
echo         Required: pnpm 9 or newer (this project pins 12.18.0 in package.json).
echo         Install it with:  npm install -g pnpm     or:  corepack enable
goto fail
:old_pnpm
echo [ERROR] pnpm !PNPM_FULL! is too old.
echo         Required: pnpm 9 or newer (this project pins 12.18.0 in package.json).
echo         Update with:  npm install -g pnpm
goto fail
:install_failed
echo [ERROR] "pnpm install" failed. Read the messages above.
goto fail
:no_env_example
echo [ERROR] Neither .env nor .env.example exists in this folder.
goto fail
:env_copy_failed
echo [ERROR] Could not create .env from .env.example.
goto fail
:api_port_busy
echo [ERROR] Port !API_PORT! (API) is already in use. Run stop.bat first, or change PORT in .env.
goto fail
:web_port_busy
echo [ERROR] Port !WEB_PORT! (web) is already in use. Run stop.bat first, or change WEB_PORT in .env.
goto fail
:db_failed
echo [ERROR] Database setup failed. Read the messages above.
goto fail
:api_timeout
echo [ERROR] The API did not become healthy within 60 seconds.
echo         Look at the "Grocery API" window for the error. Checked: http://127.0.0.1:!API_PORT!/v1/health
goto fail
:web_timeout
echo [ERROR] The web app did not respond within 120 seconds.
echo         Look at the "Grocery Web" window for the error. Checked: http://127.0.0.1:!WEB_PORT!/
goto fail
:fail
echo.
echo Launcher stopped because a step failed (see the message above).
pause
exit /b 1
