@echo off
rem One-time setup of a fresh clone on Windows (docs/SETUP.md). Safe to run again: every step checks before it changes anything.
rem Steps: prerequisites, pnpm install, git hooks, .env from .env.example, demo database, Playwright Chromium, gitleaks hint.
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0.."
echo ============================================================
echo  Grocery Compare - first-time setup
echo ============================================================

rem ---------------- 1. prerequisites ----------------
where git >nul 2>&1
if errorlevel 1 goto no_git
echo [ok] git found
where node >nul 2>&1
if errorlevel 1 goto no_node
for /f %%v in ('node -p "parseInt(process.versions.node)"') do set "NODE_MAJOR=%%v"
for /f %%v in ('node -v') do set "NODE_FULL=%%v"
if !NODE_MAJOR! LSS 20 goto old_node
echo [ok] Node.js !NODE_FULL!
where pnpm >nul 2>&1
if errorlevel 1 goto no_pnpm
for /f %%v in ('pnpm -v') do set "PNPM_FULL=%%v"
echo [ok] pnpm !PNPM_FULL!
where bash >nul 2>&1
if errorlevel 1 (
  echo [warn] bash was not found on PATH. The git hooks and scripts\*.sh need Git Bash, which comes with Git for Windows.
) else (
  echo [ok] bash found
)

rem ---------------- 2. dependencies ----------------
echo [..] pnpm install --frozen-lockfile
call pnpm install --frozen-lockfile
if errorlevel 1 goto install_failed
echo [ok] dependencies installed

rem ---------------- 3. git hooks (secret scan, forbidden paths, no trailers) ----------------
git config core.hooksPath scripts/git-hooks
if errorlevel 1 goto hooks_failed
echo [ok] git hooks enabled: core.hooksPath = scripts/git-hooks

rem ---------------- 4. .env ----------------
if exist ".env" (
  echo [ok] .env already exists - left as it is
) else (
  copy /y ".env.example" ".env" >nul
  if errorlevel 1 goto env_failed
  echo [ok] .env created from .env.example ^(demo mode: PRICE_PROVIDER=mock^)
)

rem ---------------- 5. database (demo) ----------------
if exist "apps\api\data\grocery.db" (
  echo [ok] apps\api\data\grocery.db already exists - left as it is
) else (
  echo [..] pnpm db:setup ^(creates the SQLite file, runs the migrations, seeds the demo data^)
  call pnpm db:setup
  if errorlevel 1 goto db_failed
  echo [ok] database created
)

rem ---------------- 6. Playwright browser for the end-to-end tests ----------------
echo [..] installing Playwright Chromium ^(about 150 MB, once^)
call pnpm --filter @grocery/e2e install:browsers
if errorlevel 1 (
  echo [warn] Playwright Chromium was not installed. The e2e tests need it: pnpm --filter @grocery/e2e install:browsers
) else (
  echo [ok] Playwright Chromium installed
)

rem ---------------- 7. gitleaks (optional locally, required in CI) ----------------
where gitleaks >nul 2>&1
if errorlevel 1 (
  echo [warn] gitleaks is not on PATH. The pre-commit hook then runs only a basic secret scan, and scripts\hygiene.sh fails.
  echo        Install it: winget search gitleaks, or download from https://github.com/gitleaks/gitleaks/releases
) else (
  echo [ok] gitleaks found
)

echo.
echo ============================================================
echo  Setup finished.
echo    Start the app:  run.bat        ^(demo mode, http://localhost:3000^)
echo    Real prices:    docs\RUNBOOK.md, "First start with real prices"
echo    Read first:     docs\STATUS.md
echo ============================================================
if defined NO_PAUSE exit /b 0
pause
exit /b 0

:no_git
echo [ERROR] git was not found on PATH. Install Git for Windows: https://git-scm.com/download/win
goto fail
:no_node
echo [ERROR] Node.js was not found on PATH. Required: Node.js 20 or newer: https://nodejs.org
goto fail
:old_node
echo [ERROR] Node.js !NODE_FULL! is too old. Required: Node.js 20 or newer: https://nodejs.org
goto fail
:no_pnpm
echo [ERROR] pnpm was not found on PATH. Install it with:  corepack enable    or:  npm install -g pnpm
goto fail
:install_failed
echo [ERROR] "pnpm install" failed. Read the messages above.
goto fail
:hooks_failed
echo [ERROR] Could not set core.hooksPath. Is this folder a git clone?
goto fail
:env_failed
echo [ERROR] Could not create .env from .env.example.
goto fail
:db_failed
echo [ERROR] "pnpm db:setup" failed. Read the messages above.
goto fail
:fail
echo.
echo Setup stopped. Fix the problem above and run scripts\setup-windows.bat again.
if defined NO_PAUSE exit /b 1
pause
exit /b 1
