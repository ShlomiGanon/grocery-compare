@echo off
setlocal EnableExtensions DisableDelayedExpansion
title grocery-compare - dependency test list
REM ==================================================================================================
REM grocery-compare: the machine's dependency test list (docs/SETUP.md).
REM
REM THE RULE FOR EVERY ITEM (and for anyone who adds one): new item = check, act, verify.
REM   CHECK  reads the real state of the machine: a command, a file or a version; never a record of
REM          what this script did before (there is no state file).
REM   ACT    runs only when the check fails.
REM   VERIFY runs the check again and reports PASS or FAIL.
REM So a second run changes nothing that is already in place: no reinstall of a present tool, no
REM re-setting of core.hooksPath, no rewrite of .env, no second pnpm install, no touch of a database.
REM
REM Items are REQUIRED (installed without asking in the automatic run, in list order, past failures)
REM or OPTIONAL (installed only when chosen). Git itself and the coding agent are installed by the
REM owner; the script only checks Git. No account is checked: no GitHub or agent sign-in is tested.
REM
REM Modes: no argument = the test list, the branch step, then the automatic run of the chosen branch's
REM own copy of this script, then a small menu. --auto = the automatic run alone (the same run).
REM --dry-run = every CHECK result and the ACT it would run, nothing executed, no branch step.
REM --no-winget = never call winget: Node.js and gitleaks take the per-user routes.
REM Exit code 1 when a required item fails.
REM
REM ROUTES (docs/SETUP.md, "Restricted networks and non-admin accounts"). Before any item, the script reads
REM the account (elevated administrator, a member of Administrators without elevation, or a standard user,
REM from the SIDs in whoami /groups) and asks winget --version with a short timeout. Node.js and gitleaks
REM go through winget only when winget answers AND the run is elevated; otherwise, or when winget fails or
REM times out, they come per-user from scripts\setup-direct.ps1: the portable Node.js LTS zip from
REM nodejs.org checked against SHASUMS256.txt, the pinned gitleaks zip checked against its sha256, each
REM into %LOCALAPPDATA% and the user PATH. Every winget call has a hard timeout, GCMP_WINGET_TIMEOUT
REM seconds, default 600, four times that for the optional 2-3 GB items; on timeout winget is killed with
REM every process it started and is not called again in that run. The test list shows each item's route.
REM GCMP-SETUP-AUTO-MODE: this marker tells a launcher that this version accepts --auto.
REM Batch rules kept here: no %VAR% that changes inside a ( ) block (flat code, "if ... goto" and
REM call :subroutine instead); parentheses in echo text escaped as ^( ^); no unescaped angle brackets;
REM command output is read through :READ_CLEAN. Port 4010 is never used: the smoke check of item 14
REM takes a free port from the system.
REM ==================================================================================================

set "SELF=%~f0"
set "SELF_DIR=%~dp0."
set "ORIG_ARGS=%*"
set "FROM_TEMP="
set "AUTO="
set "DRY="
set "THEN_MENU="
set "SCRIPT_DIR="
set "NO_WINGET="

:ARGS
if "%~1"=="" goto :ARGS_DONE
if /i "%~1"=="--from-temp" set "FROM_TEMP=1" & set "SCRIPT_DIR=%~2" & shift & shift & goto :ARGS
if /i "%~1"=="--auto" set "AUTO=1"
if /i "%~1"=="--dry-run" set "DRY=1"
if /i "%~1"=="--then-menu" set "THEN_MENU=1"
if /i "%~1"=="--no-winget" set "NO_WINGET=1"
shift
goto :ARGS
:ARGS_DONE

REM The script runs from a copy in the temporary folder, so that a branch switch, which may replace this
REM very file, cannot change the file cmd is reading.
if defined FROM_TEMP goto :FIND_PROJECT
del "%TEMP%\gcmp-setup-run-*.bat" >nul 2>&1
set "RUN_COPY=%TEMP%\gcmp-setup-run-%RANDOM%.bat"
copy /y "%SELF%" "%RUN_COPY%" >nul 2>&1
if not exist "%RUN_COPY%" goto :IN_PLACE
"%RUN_COPY%" --from-temp "%SELF_DIR%" %ORIG_ARGS%
:IN_PLACE
echo [NOTE] The temporary copy could not be made; running in place. Do not choose another branch in this run.
set "SCRIPT_DIR=%SELF_DIR%"

:FIND_PROJECT
REM The project is the clone the script sits in (scripts -> one level up).
for %%I in ("%SCRIPT_DIR%\..") do set "PROJECT_DIR=%%~fI"
set "API_DIR=%PROJECT_DIR%\apps\api"
set "E2E_DIR=%PROJECT_DIR%\apps\e2e"
set "VS_INSTALLER=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer"
set "VSWHERE=%VS_INSTALLER%\vswhere.exe"
set "VS_COMPONENTS=--add Microsoft.VisualStudio.Component.VC.Tools.x86.x64 --add Microsoft.VisualStudio.Component.Windows11SDK.26100"
set "SDK_INCLUDE=%ProgramFiles(x86)%\Windows Kits\10\Include"
set "GL_VERSION=8.30.1"
set "GL_SHA256=d29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e"
set "GL_DIR=%LOCALAPPDATA%\gitleaks"
set "NODE_DIR=%LOCALAPPDATA%\nodejs"
set "DIRECT_PS1=%SCRIPT_DIR%\setup-direct.ps1"
set "PS_RUN=powershell -NoProfile -ExecutionPolicy Bypass -File"
set "WG_TIMEOUT=600"
if defined GCMP_WINGET_TIMEOUT set /a "WG_TIMEOUT=GCMP_WINGET_TIMEOUT+0"
if %WG_TIMEOUT% LSS 1 set "WG_TIMEOUT=600"
set /a "WG_TIMEOUT_LONG=WG_TIMEOUT*4"
set "WG_PROBE_TIMEOUT=20"
set "WINGET_LINKS=%LOCALAPPDATA%\Microsoft\WinGet\Links"
set "TMPF=%TEMP%\gcmp-setup-%RANDOM%.txt"
set "ALL=1 2 3 4 5 6 7 8 9 10 11 12 13 14"
set "REQUIRED=1 2 3 4 5 6 7 8 9 10 11"
set "OPTIONAL=12 13 14"
set "ENV_CREATED="
set "ENV_EMPTY_KEYS="

set "N_1=Git"
set "N_2=Git identity, global name and e-mail"
set "N_3=Node.js LTS with npm"
set "N_4=pnpm, the version in package.json"
set "N_5=gitleaks, the secret scanner"
set "N_6=.env from .env.example"
set "N_7=Project packages, pnpm install"
set "N_8=better-sqlite3 native binary"
set "N_9=Playwright Chromium, for the e2e tests"
set "N_10=Commit hooks and the secret scan"
set "N_11=Demo database"
set "N_12=Visual Studio C++ build tools + Windows SDK"
set "N_13=Docker Desktop, for the docker CI job"
set "N_14=Production build and API smoke check"
for %%N in (%REQUIRED%) do set "K_%%N=required"
for %%N in (%OPTIONAL%) do set "K_%%N=optional"

REM What each ACT does, in words: --dry-run prints it instead of running it.
REM D_3, D_5, D_12 and D_13 depend on the route and are set by :PLAN_ROUTES.
set "D_1=nothing: Git is installed by the owner from git-scm.com"
set "D_2=nothing: the identity needs your own name and e-mail"
set "D_4=corepack enable, else npm install -g pnpm at the version in package.json"
set "D_6=copy .env.example to .env and list the keys left empty"
set "D_7=pnpm install --frozen-lockfile at the repository root"
set "D_8=pnpm --filter @grocery/api rebuild better-sqlite3"
set "D_9=pnpm --filter @grocery/e2e exec playwright install chromium"
set "D_10=bash scripts/install-hooks.sh"
set "D_11=pnpm db:setup with PRICE_PROVIDER=mock"
set "D_14=pnpm -r build, then the API smoke check on a free port with DATABASE_PATH=:memory:"

REM The planned route of each item, shown in the test list until the item is acted on (P_3, P_5, P_12
REM and P_13 are set by :PLAN_ROUTES); RT_n is the route an ACT took in this run.
set "P_1=by hand"
set "P_2=by hand"
set "P_4=corepack/npm"
for %%N in (6 7 8 9 10 11 14) do set "P_%%N=script"

REM The account and winget are read once; an automatic run started by this script inherits the result.
if defined GCMP_SETUP_PROBED goto :PROBED
call :DETECT_ACCOUNT
call :DETECT_WINGET
set "GCMP_SETUP_PROBED=1"
:PROBED
call :PLAN_ROUTES

:BANNER
echo.
echo ==================================================================
echo   grocery-compare - dependency test list
echo ==================================================================
echo   Project:  %PROJECT_DIR%
echo   Each item: CHECK the machine, ACT only when the check fails, VERIFY.
echo   Required items are installed without asking; optional ones only when chosen.
echo   No sign-in is checked ^(GitHub, the coding agent^).
echo   Account:  %V_ACCOUNT%
echo   winget:   %WINGET_STATE%
if defined USE_WINGET echo   Routes:   winget for Node.js and gitleaks, each call stopped after %WG_TIMEOUT% s; a per-user download if winget fails.
if not defined USE_WINGET echo   Routes:   per-user downloads for Node.js and gitleaks, no administrator and no winget needed - %DIRECT_WHY%.
if "%ACCOUNT%"=="standard" echo   [NOTE] Optional items 12 and 13 install for all users and need an administrator; they are not attempted.
if defined DRY goto :DRY
if defined AUTO goto :AUTO

REM ==================================================================================================
REM WITHOUT --auto: the test list, the branch step, then the chosen branch's own automatic run
REM ==================================================================================================
echo.
echo [CHECKING] Running every check; nothing is installed yet...
call :CHECK_BRANCH
call :CHECK_ALL
call :SHOW_LIST "Start-up test list - nothing installed yet"
echo.
echo ==== Branch ====
call :CHOOSE_BRANCH
call :CHECK_BRANCH
echo [NOW] %V_BRANCH%.
if defined BR_HINT echo        %BR_HINT%
set "TARGET=%PROJECT_DIR%\scripts\setup-windows.bat"
set "TARGET_WHY=has no scripts\setup-windows.bat"
if not exist "%TARGET%" goto :TARGET_OLD
set "TARGET_WHY=holds an older setup-windows.bat that has no --auto"
findstr /c:"GCMP-SETUP-AUTO-MODE" "%TARGET%" >nul 2>&1 || goto :TARGET_OLD
set "TARGET_WHY=has the script, but it could not be copied to the temporary folder"
set "TARGET_COPY=%TEMP%\gcmp-setup-run-auto-%RANDOM%.bat"
copy /y "%TARGET%" "%TARGET_COPY%" >nul 2>&1
if not exist "%TARGET_COPY%" goto :TARGET_OLD
echo.
echo [NEXT] Running the automatic run of branch %BRANCH%'s own copy of this script ^(--auto^), once.
del "%TMPF%" >nul 2>&1
"%TARGET_COPY%" --from-temp "%SCRIPT_DIR%" --auto --then-menu
:TARGET_OLD
echo.
echo [NOTE] Branch %BRANCH% %TARGET_WHY%;
echo        this run goes on with its own automatic mode on that branch.
set "THEN_MENU=1"
goto :AUTO

REM ==================================================================================================
REM THE DRY RUN (--dry-run): every check, and what would be done; nothing is installed or switched
REM ==================================================================================================
:DRY
echo   [DRY-RUN] Nothing is installed, created, rebuilt or switched; the branch step is skipped.
call :CHECK_BRANCH
echo.
echo [CHECKING] Running every check...
call :CHECK_ALL
call :SHOW_LIST "Dry run - the CHECK results"
set "DRY_REQ_FAIL=%CNT_REQ_FAIL%"
echo.
echo ==== What a real run would do ====
for %%N in (%ALL%) do call :RUN_ITEM %%N
call :SUMMARY_BODY
call :CLEANUP
if "%DRY_REQ_FAIL%"=="0" exit /b 0
exit /b 1

REM ==================================================================================================
REM THE AUTOMATIC RUN (--auto, and the end of a run without it)
REM ==================================================================================================
:AUTO
call :CHECK_BRANCH
echo.
echo ==== Automatic run on %V_BRANCH% ====
echo [CHECKING] Running every check...
call :CHECK_ALL
call :SHOW_LIST "Before the automatic run"
call :AUTO_REQUIRED
call :ASK_OPTIONAL
echo.
echo [CHECKING] Running every check again for the final list...
call :CHECK_ALL
call :SHOW_LIST "Final test list"
call :SUMMARY_BODY
if defined THEN_MENU goto :MENU
call :CLEANUP
if "%CNT_REQ_FAIL%"=="0" exit /b 0
exit /b 1

:MENU
echo.
echo   What to do now:
echo     L   show the test list again
echo     R   re-run the checks and the automatic install of the required items
echo     O   choose optional items
echo     S   summary and exit
set "CHOICE="
set /p "CHOICE=  Your choice: "
if not defined CHOICE goto :MENU_EMPTY
set "EMPTY_ANSWERS=0"
set "CHOICE=%CHOICE:"=%"
if /i "%CHOICE%"=="L" call :SHOW_LIST "Test list" & goto :MENU
if /i "%CHOICE%"=="R" goto :MENU_R
if /i "%CHOICE%"=="O" goto :MENU_O
if /i "%CHOICE%"=="S" goto :MENU_S
echo [SKIPPED] "%CHOICE%" is not one of L, R, O, S.
goto :MENU
:MENU_EMPTY
set /a EMPTY_ANSWERS+=1
if %EMPTY_ANSWERS% GEQ 3 goto :MENU_S
goto :MENU
:MENU_R
call :CHECK_ALL
call :AUTO_REQUIRED
call :CHECK_ALL
call :SHOW_LIST "Test list after the re-run"
goto :MENU
:MENU_O
call :CHECK_ALL
call :ASK_OPTIONAL
call :CHECK_ALL
call :SHOW_LIST "Test list after the optional items"
goto :MENU
:MENU_S
call :CHECK_ALL
call :SHOW_LIST "Final test list"
call :SUMMARY_BODY
call :CLEANUP
echo.
set /p "=  Press Enter to close. " <nul
set "CLOSE="
set /p "CLOSE="
if "%CNT_REQ_FAIL%"=="0" exit /b 0
exit /b 1

:CLEANUP
del "%TMPF%" >nul 2>&1
exit /b 0

REM ==================================================================================================
REM RUNNING ITEMS: check, act only when the check fails, verify
REM ==================================================================================================
:CHECK_ALL
for %%N in (%ALL%) do call :CHECK_ONE %%N
exit /b 0

:CHECK_ONE
set "H_%~1="
call :CHECK_%~1
exit /b 0

:AUTO_REQUIRED
echo.
echo ==== Installing the missing required items, in list order ====
for %%N in (%REQUIRED%) do call :RUN_ITEM %%N
exit /b 0

:RUN_ITEM
set "RI=%~1"
set "AH_%RI%="
set "ACT_HINT="
call :CHECK_ONE %RI%
call set "RI_S=%%S_%RI%%%"
call set "RI_NAME=%%N_%RI%%%"
call set "RI_V=%%V_%RI%%%"
call set "RI_K=%%K_%RI%%%"
call set "RI_D=%%D_%RI%%%"
if "%RI_S%"=="PASS" echo [CHECK]  %RI%. %RI_NAME%: PASS, no change - %RI_V%& exit /b 0
echo.
echo [CHECK]  %RI%. %RI_NAME%: FAIL - %RI_V%
if defined DRY if "%RI_K%"=="optional" echo [DRY-RUN] would run, only if chosen: %RI_D%& exit /b 0
if defined DRY echo [DRY-RUN] would run: %RI_D%& exit /b 0
set "ACT_ROUTE=script"
call :ACT_%RI%
set "RT_%RI%=%ACT_ROUTE%"
call :CHECK_ONE %RI%
call set "RI_S=%%S_%RI%%%"
call set "RI_V=%%V_%RI%%%"
if "%RI_S%"=="PASS" echo [VERIFY] %RI%. %RI_NAME%: PASS via %ACT_ROUTE% - %RI_V%& exit /b 0
if defined ACT_HINT set "AH_%RI%=%ACT_HINT%"
call set "RI_H=%%H_%RI%%%"
if defined ACT_HINT set "RI_H=%ACT_HINT%"
echo [VERIFY] %RI%. %RI_NAME%: FAIL - %RI_V%
echo          next: %RI_H%
exit /b 0

:ASK_OPTIONAL
echo.
echo ==== Optional items ====
set "OPT_MISSING="
for %%N in (%OPTIONAL%) do call :OPT_LINE %%N
if not defined OPT_MISSING echo [OPTIONAL] Every optional item is already in place; nothing to choose.& exit /b 0
set "OPT_PICK="
set /p "OPT_PICK=  Optional items to install - numbers, A for all, Enter for none: "
if not defined OPT_PICK echo [OPTIONAL] None chosen.& exit /b 0
set "OPT_PICK=%OPT_PICK:"=%"
if /i "%OPT_PICK%"=="A" set "OPT_PICK=%OPTIONAL%"
for %%N in (%OPT_PICK%) do call :PICK_OPTIONAL %%N
exit /b 0
:OPT_LINE
call set "OL_S=%%S_%~1%%"
call set "OL_NAME=%%N_%~1%%"
call set "OL_V=%%V_%~1%%"
if not "%OL_S%"=="PASS" set "OPT_MISSING=1"
echo     %~1. %OL_NAME%: %OL_S% - %OL_V%
exit /b 0
:PICK_OPTIONAL
set "PO_OK="
for %%K in (%OPTIONAL%) do if "%%K"=="%~1" set "PO_OK=1"
if not defined PO_OK echo [SKIPPED] "%~1" is not an optional item number.& exit /b 0
set "CHOSEN_%~1=1"
call :RUN_ITEM %~1
exit /b 0

REM ---------- The account, winget, and the route of each installing item ----------
:DETECT_ACCOUNT
REM From the SIDs in whoami /groups, which do not depend on the Windows language: S-1-16-12288 is the
REM high mandatory level of an elevated run; S-1-5-32-544 is the Administrators group, listed also when
REM UAC filters it out ("used for deny only") in a run that is not elevated.
set "ACCOUNT=standard"
set "V_ACCOUNT=standard user, no administrator rights"
whoami /groups > "%TMPF%" 2>nul
findstr /c:"S-1-5-32-544" "%TMPF%" >nul 2>&1 && set "ACCOUNT=filtered"
findstr /c:"S-1-16-12288" "%TMPF%" >nul 2>&1 && set "ACCOUNT=elevated"
if "%ACCOUNT%"=="filtered" set "V_ACCOUNT=member of Administrators, but this run is not elevated, so no administrator rights now"
if "%ACCOUNT%"=="elevated" set "V_ACCOUNT=administrator, elevated"
exit /b 0

:DETECT_WINGET
REM WINGET_OK = winget answered winget --version within WG_PROBE_TIMEOUT seconds.
set "WINGET_OK="
set "WINGET_EXE="
if defined NO_WINGET set "WINGET_STATE=not used, --no-winget" & exit /b 0
set "WINGET_STATE=not found"
where.exe winget > "%TMPF%" 2>nul || exit /b 0
set /p WINGET_EXE=<"%TMPF%"
set "WINGET_STATE=found, but scripts\setup-direct.ps1 is missing, so it cannot be called with a timeout"
if not exist "%DIRECT_PS1%" exit /b 0
set "GCMP_WG_EXE=%WINGET_EXE%"
set "GCMP_WG_ARGS=--version"
%PS_RUN% "%DIRECT_PS1%" -Action Winget -TimeoutSec %WG_PROBE_TIMEOUT% > "%TMPF%" 2>&1
set "WG_RC=%ERRORLEVEL%"
if "%WG_RC%"=="124" set "WINGET_STATE=found, but winget --version did not answer in %WG_PROBE_TIMEOUT% s, so it is not used" & exit /b 0
if not "%WG_RC%"=="0" set "WINGET_STATE=found, but winget --version failed with code %WG_RC%, so it is not used" & exit /b 0
set "WG_V="
call :READ_CLEAN WG_V
set "WINGET_OK=1"
set "WINGET_STATE=winget %WG_V%"
exit /b 0

:PLAN_ROUTES
REM USE_WINGET = Node.js and gitleaks go through winget: it answers and the run is elevated (a machine-wide
REM install that needs elevation would otherwise wait for a prompt that may never come). Anything else:
REM the per-user routes, with the reason in DIRECT_WHY.
set "USE_WINGET="
set "DIRECT_WHY="
if not defined WINGET_OK set "DIRECT_WHY=winget is not usable, see the line above"
if defined WINGET_OK if not "%ACCOUNT%"=="elevated" set "DIRECT_WHY=this run has no administrator rights"
if not defined DIRECT_WHY set "USE_WINGET=1"
set "P_3=portable"
set "D_3=per-user: the Node.js LTS portable zip from nodejs.org, SHA256 checked against SHASUMS256.txt, into %NODE_DIR%, added to the user PATH"
set "P_5=portable"
set "D_5=per-user: the pinned gitleaks %GL_VERSION% zip from GitHub, sha256 checked, into %GL_DIR%, added to the user PATH"
if defined USE_WINGET set "P_3=winget" & set "D_3=winget install OpenJS.NodeJS.LTS, stopped after %WG_TIMEOUT% s; if it fails, the per-user portable zip from nodejs.org"
if defined USE_WINGET set "P_5=winget" & set "D_5=winget install Gitleaks.Gitleaks, stopped after %WG_TIMEOUT% s; if it fails, the pinned gitleaks %GL_VERSION% zip into %GL_DIR%"
set "P_12=winget"
set "D_12=winget install Microsoft.VisualStudio.2022.BuildTools with the C++ tools and the Windows 11 SDK, stopped after %WG_TIMEOUT_LONG% s, or add them to the installed Visual Studio"
set "P_13=winget"
set "D_13=winget install Docker.DockerDesktop, stopped after %WG_TIMEOUT_LONG% s"
if not defined WINGET_OK set "P_12=by hand" & set "D_12=nothing: winget is not usable here; install the Build Tools by hand"
if not defined WINGET_OK set "P_13=by hand" & set "D_13=nothing: winget is not usable here; install Docker Desktop by hand"
if "%ACCOUNT%"=="standard" set "P_12=needs admin" & set "D_12=nothing: an all-users install, and this account has no administrator rights"
if "%ACCOUNT%"=="standard" set "P_13=needs admin" & set "D_13=nothing: an all-users install, and this account has no administrator rights"
exit /b 0

:NEED_WINGET_ADMIN
REM For the optional all-users items 12 and 13, which have no per-user route.
if "%ACCOUNT%"=="standard" goto :NEED_ADMIN_NO
if defined WINGET_OK exit /b 0
echo [ACT]    winget is not usable here, so this item is not installed: %WINGET_STATE%.
set "ACT_ROUTE=by hand"
set "ACT_HINT=install it by hand, or fix winget, then O"
exit /b 1
:NEED_ADMIN_NO
echo [ACT]    This item installs for all users and needs an administrator; this account has none, so it is not attempted.
set "ACT_ROUTE=needs admin"
set "ACT_HINT=ask an administrator to install it, or run the script from an administrator account"
exit /b 1

:WINGET
REM %1 = the winget package id; further arguments are passed to winget. The call is stopped after WG_T
REM seconds (WG_TIMEOUT unless the caller set WG_T); after a timeout winget is not called again in this run.
if not defined WG_T set "WG_T=%WG_TIMEOUT%"
echo [ACT]    winget install %~1 - at most %WG_T% s; approve a Windows prompt if one appears...
set "GCMP_WG_EXE=%WINGET_EXE%"
set "GCMP_WG_ARGS=install --id %* -e --source winget --accept-package-agreements --accept-source-agreements --disable-interactivity"
%PS_RUN% "%DIRECT_PS1%" -Action Winget -TimeoutSec %WG_T%
set "WG_RC=%ERRORLEVEL%"
set "WG_T="
if "%WG_RC%"=="0" exit /b 0
if not "%WG_RC%"=="124" echo [ACT]    winget ended with code %WG_RC%; the verify step decides.& exit /b 0
set "WINGET_OK="
set "WINGET_STATE=timed out in this run and was stopped, so it is not called again"
call :PLAN_ROUTES
echo [ACT]    winget was stopped; it is not called again in this run.
exit /b 0

:DIRECT
REM %1 = Node or Gitleaks: the per-user route of scripts\setup-direct.ps1. Sets ACT_HINT when it fails.
if not exist "%DIRECT_PS1%" (set "ACT_HINT=scripts\setup-direct.ps1 is missing: update the branch, then R" & exit /b 0)
%PS_RUN% "%DIRECT_PS1%" -Action %1 -GitleaksVersion %GL_VERSION% -GitleaksSha256 %GL_SHA256%
if errorlevel 1 set "ACT_HINT=the per-user download failed, its message is above; check that nodejs.org and github.com are reachable, then R"
exit /b 0

:READ_CLEAN
REM %1 = a variable: set from the first line of the temporary file, without characters cmd treats as special.
set "CL="
set /p CL=<"%TMPF%"
if not defined CL exit /b 0
set "CL=%CL:"=%"
set "CL=%CL:<=%"
set "CL=%CL:>=%"
set "CL=%CL:|=%"
set "CL=%CL:&=+%"
set "CL=%CL:(=%"
set "CL=%CL:)=%"
set "%~1=%CL%"
exit /b 0

:FIND_BASH
REM GIT_BASH = Git for Windows' own bash, found next to git.exe (never WSL's bash.exe in System32).
set "GIT_BASH="
set "GIT_EXE="
where.exe git > "%TMPF%" 2>nul || exit /b 0
set /p GIT_EXE=<"%TMPF%"
for %%G in ("%GIT_EXE%") do set "GIT_HOME1=%%~dpG.."
for %%G in ("%GIT_EXE%") do set "GIT_HOME2=%%~dpG..\.."
if exist "%GIT_HOME1%\bin\bash.exe" for %%B in ("%GIT_HOME1%\bin\bash.exe") do set "GIT_BASH=%%~fB"
if defined GIT_BASH exit /b 0
if exist "%GIT_HOME2%\bin\bash.exe" for %%B in ("%GIT_HOME2%\bin\bash.exe") do set "GIT_BASH=%%~fB"
exit /b 0

REM ==================================================================================================
REM THE TEST LIST
REM ==================================================================================================
:SHOW_LIST
set "CNT_PASS=0"
set "CNT_FAIL=0"
set "CNT_REQ_FAIL=0"
set "CNT_SKIP=0"
echo.
echo   %~1 - %V_BRANCH%
echo   --------------------------------------------------------------------------------------------
echo   Result   Kind       #   Item                                         Route              Found / reason
echo   --------------------------------------------------------------------------------------------
for %%N in (%ALL%) do call :PRINT_LINE %%N
echo   --------------------------------------------------------------------------------------------
echo   PASS %CNT_PASS%   FAIL %CNT_FAIL% ^(required %CNT_REQ_FAIL%^)   SKIPPED %CNT_SKIP%
exit /b 0

:PRINT_LINE
call set "PL_S=%%S_%~1%%"
call set "PL_K=%%K_%~1%%"
call set "PL_NAME=%%N_%~1%%"
call set "PL_V=%%V_%~1%%"
call set "PL_H=%%H_%~1%%"
call set "PL_AH=%%AH_%~1%%"
call set "PL_CH=%%CHOSEN_%~1%%"
call set "PL_RT=%%RT_%~1%%"
call set "PL_P=%%P_%~1%%"
REM The route: the one an ACT took in this run; else "already present" for a pass; else the plan.
if not defined PL_RT if "%PL_S%"=="PASS" set "PL_RT=already present"
if not defined PL_RT set "PL_RT=plan: %PL_P%"
if defined PL_AH set "PL_H=%PL_AH%"
set "PL_R=%PL_S%"
if "%PL_K%"=="optional" if "%PL_S%"=="FAIL" if not defined PL_CH set "PL_R=SKIPPED"
if "%PL_R%"=="SKIPPED" set "PL_V=optional, not chosen - %PL_V%"
if "%PL_R%"=="PASS" set /a CNT_PASS+=1
if "%PL_R%"=="FAIL" set /a CNT_FAIL+=1
if "%PL_R%"=="FAIL" if "%PL_K%"=="required" set /a CNT_REQ_FAIL+=1
if "%PL_R%"=="SKIPPED" set /a CNT_SKIP+=1
set "PL_RP=%PL_R%         "
set "PL_KP=%PL_K%           "
set "PL_NUM=%~1   "
set "PL_NP=%PL_NAME%                                                  "
set "PL_RTP=%PL_RT%                   "
echo   %PL_RP:~0,8% %PL_KP:~0,10% %PL_NUM:~0,3% %PL_NP:~0,44% %PL_RTP:~0,18% %PL_V%
if "%PL_R%"=="FAIL" echo   %PL_RP:~0,8% %PL_KP:~0,10%     next: %PL_H%
exit /b 0

:SUMMARY_BODY
echo.
echo ==================================================================
echo   SUMMARY
echo ==================================================================
set "SM_LIST="
for %%N in (%ALL%) do call :SUMMARY_COLLECT %%N PASS
echo   Passed:%SM_LIST%
set "SM_LIST="
for %%N in (%ALL%) do call :SUMMARY_COLLECT %%N SKIPPED
if defined SM_LIST echo   Skipped, optional and not chosen:%SM_LIST%
echo   Failed:
set "SM_ANY="
for %%N in (%ALL%) do call :SUMMARY_FAIL %%N
if not defined SM_ANY echo     nothing
echo.
echo   For you to do by hand:
if not "%S_2%"=="PASS" echo     - The git identity: git config --global user.name YOUR-NAME and git config --global user.email YOUR-E-MAIL.
if defined ENV_EMPTY_KEYS echo     - .env: these keys are empty; fill them only when needed, demo mode needs none:%ENV_EMPTY_KEYS%
echo     - GitHub: the first push or fetch opens a sign-in window ^(Git Credential Manager^); sign in there.
echo     - The coding agent: set it up once per docs/AGENT_SETUP.md ^(CLI, local settings, the apple-design plugin^).
echo     - Then start the agent:
echo         cd /d "%PROJECT_DIR%"
echo         claude
echo       and give it this start prompt:
echo         Read AGENTS.md and continue.
echo     - Without the agent: run.bat starts the app in demo mode, http://localhost:3000.
exit /b 0
:SUMMARY_COLLECT
call set "SC_S=%%S_%~1%%"
call set "SC_K=%%K_%~1%%"
call set "SC_CH=%%CHOSEN_%~1%%"
set "SC_R=%SC_S%"
if "%SC_K%"=="optional" if "%SC_S%"=="FAIL" if not defined SC_CH set "SC_R=SKIPPED"
if "%SC_R%"=="%~2" set "SM_LIST=%SM_LIST% %~1"
exit /b 0
:SUMMARY_FAIL
call set "SF_S=%%S_%~1%%"
call set "SF_K=%%K_%~1%%"
call set "SF_CH=%%CHOSEN_%~1%%"
if not "%SF_S%"=="FAIL" exit /b 0
if "%SF_K%"=="optional" if not defined SF_CH exit /b 0
call set "SF_NAME=%%N_%~1%%"
call set "SF_V=%%V_%~1%%"
call set "SF_H=%%H_%~1%%"
call set "SF_AH=%%AH_%~1%%"
if defined SF_AH set "SF_H=%SF_AH%"
set "SM_ANY=1"
echo     %~1. %SF_NAME% [%SF_K%] - %SF_V%
echo        next: %SF_H%
exit /b 0

REM ==================================================================================================
REM THE ITEMS. Each has CHECK_n (sets S_n = PASS or FAIL, V_n = what was found or why not, H_n = the
REM next thing to try) and ACT_n (run only after a failed check; may set ACT_HINT).
REM ==================================================================================================

REM ---------- 1. Git (required; installed by the owner, so only checked) ----------
:CHECK_1
set "S_1=FAIL"
set "V_1=not found"
set "H_1=install Git from git-scm.com, then open a new terminal and run the script again"
where.exe git >nul 2>&1 || exit /b 0
git --version > "%TMPF%" 2>nul
call :READ_CLEAN V_1
set "S_1=PASS"
exit /b 0
:ACT_1
set "ACT_ROUTE=by hand"
echo [ACT]    Git is installed by the owner from git-scm.com; this script does not install it.
exit /b 0

REM ---------- 2. Git identity (required; needs your name and e-mail, so never set by the script) ----------
:CHECK_2
set "S_2=FAIL"
set "V_2=user.name or user.email is not set"
set "H_2=git config --global user.name YOUR-NAME and git config --global user.email YOUR-E-MAIL, then R"
where.exe git >nul 2>&1 || exit /b 0
set "GN="
set "GE="
git config --global user.name > "%TMPF%" 2>nul
set /p GN=<"%TMPF%"
git config --global user.email > "%TMPF%" 2>nul
set /p GE=<"%TMPF%"
if not defined GN exit /b 0
if not defined GE exit /b 0
set "S_2=PASS"
set "V_2=set, values not shown"
exit /b 0
:ACT_2
set "ACT_ROUTE=by hand"
echo [ACT]    The identity needs your own name and e-mail, so the automatic run does not set it.
exit /b 0

REM ---------- 3. Node.js LTS with npm (required; the project needs Node 20 or newer) ----------
:CHECK_3
set "S_3=FAIL"
set "V_3=not found"
set "H_3=install the LTS from nodejs.org, then open a new terminal"
REM The per-user route's folder, when an earlier run put Node.js there but this terminal predates it.
where.exe node >nul 2>&1 || if exist "%NODE_DIR%\node.exe" set "PATH=%NODE_DIR%;%PATH%"
where.exe node >nul 2>&1 || exit /b 0
node --version > "%TMPF%" 2>nul
set "NODE_V="
call :READ_CLEAN NODE_V
node -p "parseInt(process.versions.node)" > "%TMPF%" 2>nul
set "NODE_MAJOR=0"
set /p NODE_MAJOR=<"%TMPF%"
call npm.cmd --version > "%TMPF%" 2>nul
set "NPM_V="
call :READ_CLEAN NPM_V
set "V_3=Node %NODE_V%, npm %NPM_V%"
if %NODE_MAJOR% LSS 20 set "V_3=Node %NODE_V% is too old; 20 or newer is needed" & exit /b 0
set "S_3=PASS"
exit /b 0
:ACT_3
if not defined USE_WINGET goto :ACT_3_DIRECT
set "ACT_ROUTE=winget"
call :WINGET OpenJS.NodeJS.LTS --silent
set "PATH=%PATH%;%ProgramFiles%\nodejs;%APPDATA%\npm"
call :CHECK_3
if "%S_3%"=="PASS" exit /b 0
echo [ACT]    winget did not give a working Node.js; trying the per-user portable zip.
set "ACT_ROUTE=winget+portable"
goto :ACT_3_ZIP
:ACT_3_DIRECT
echo [ACT]    Per-user route, because %DIRECT_WHY%.
set "ACT_ROUTE=portable"
:ACT_3_ZIP
call :DIRECT Node
set "PATH=%NODE_DIR%;%PATH%"
exit /b 0

REM ---------- 4. pnpm (required; the version pinned in package.json's packageManager, if set) ----------
:CHECK_4
set "S_4=FAIL"
set "V_4=not found"
set "H_4=install Node.js, item 3, then R; or by hand: npm install -g pnpm"
set "PNPM_WANT="
where.exe node >nul 2>&1 || exit /b 0
pushd "%PROJECT_DIR%"
node -p "((require('./package.json').packageManager)||'').replace(/^pnpm@/,'').split('+')[0]" > "%TMPF%" 2>nul
popd
call :READ_CLEAN PNPM_WANT
if defined PNPM_WANT set "D_4=corepack enable, else npm install -g pnpm@%PNPM_WANT%"
where.exe pnpm >nul 2>&1 || exit /b 0
pushd "%PROJECT_DIR%"
call pnpm --version > "%TMPF%" 2>nul
popd
set "PNPM_V="
call :READ_CLEAN PNPM_V
set "V_4=pnpm %PNPM_V%"
if not defined PNPM_WANT set "S_4=PASS" & set "V_4=pnpm %PNPM_V%, no version pinned" & exit /b 0
set "H_4=R installs pnpm %PNPM_WANT%; or by hand: npm install -g pnpm@%PNPM_WANT%"
if not "%PNPM_V%"=="%PNPM_WANT%" set "V_4=pnpm %PNPM_V%; package.json pins %PNPM_WANT%" & exit /b 0
set "S_4=PASS"
set "V_4=pnpm %PNPM_V%, as pinned in package.json"
exit /b 0
:ACT_4
where.exe node >nul 2>&1 || (set "ACT_HINT=install Node.js first, item 3, then R" & exit /b 0)
set "ACT_ROUTE=npm"
REM Node.js 25 and newer no longer ship corepack; npm is then the route.
where.exe corepack >nul 2>&1 || goto :ACT_4_NPM
set "ACT_ROUTE=corepack"
echo [ACT]    corepack enable ^(pnpm then follows packageManager in package.json^).
call corepack enable >nul 2>&1
call :CHECK_4
if "%S_4%"=="PASS" exit /b 0
echo [ACT]    corepack did not give the pinned pnpm ^(it may need an administrator terminal^); trying npm.
set "ACT_ROUTE=corepack+npm"
:ACT_4_NPM
set "PNPM_SPEC=pnpm"
if defined PNPM_WANT set "PNPM_SPEC=pnpm@%PNPM_WANT%"
echo [ACT]    npm install -g %PNPM_SPEC%
call npm.cmd install -g %PNPM_SPEC%
if errorlevel 1 echo [ACT]    npm ended with code %ERRORLEVEL%; the verify step decides.
set "PATH=%APPDATA%\npm;%PATH%"
exit /b 0

REM ---------- 5. gitleaks (required: the pre-commit hook and scripts/hygiene.sh use it) ----------
:CHECK_5
set "S_5=FAIL"
set "V_5=not found"
set "H_5=R installs it; or by hand from github.com/gitleaks/gitleaks/releases, on PATH"
where.exe gitleaks >nul 2>&1 && goto :CHECK_5_VERSION
REM Installed in an earlier run or by winget just now, but not on this terminal's PATH yet: winget puts a
REM portable package in a Links folder when it can make links, otherwise in its Packages folder (and adds
REM that to the user PATH, which only new terminals see); the zip fallback uses %GL_DIR%.
set "GL_FOUND="
if exist "%WINGET_LINKS%\gitleaks.exe" set "GL_FOUND=%WINGET_LINKS%"
for /d %%D in ("%LOCALAPPDATA%\Microsoft\WinGet\Packages\Gitleaks.Gitleaks_*") do if exist "%%~fD\gitleaks.exe" set "GL_FOUND=%%~fD"
if not defined GL_FOUND if exist "%GL_DIR%\gitleaks.exe" set "GL_FOUND=%GL_DIR%"
if defined GL_FOUND set "PATH=%PATH%;%GL_FOUND%"
where.exe gitleaks >nul 2>&1 || exit /b 0
:CHECK_5_VERSION
gitleaks version > "%TMPF%" 2>nul
set "GL_V="
call :READ_CLEAN GL_V
if not defined GL_V set "V_5=found, but gitleaks version gave no answer" & exit /b 0
set "S_5=PASS"
set "V_5=gitleaks %GL_V%"
exit /b 0
:ACT_5
if not defined USE_WINGET goto :ACT_5_DIRECT
set "ACT_ROUTE=winget"
call :WINGET Gitleaks.Gitleaks
call :CHECK_5
if "%S_5%"=="PASS" exit /b 0
echo [ACT]    winget did not give a working gitleaks; trying the pinned release zip.
set "ACT_ROUTE=winget+portable"
goto :ACT_5_ZIP
:ACT_5_DIRECT
echo [ACT]    Per-user route, because %DIRECT_WHY%.
set "ACT_ROUTE=portable"
:ACT_5_ZIP
call :DIRECT Gitleaks
set "PATH=%PATH%;%GL_DIR%"
exit /b 0

REM ---------- 6. .env (required): created from .env.example only if absent, never overwritten ----------
:CHECK_6
set "S_6=FAIL"
set "V_6=no .env"
set "H_6=R creates it; or by hand: copy .env.example .env"
set "ENV_EMPTY_KEYS="
if not exist "%PROJECT_DIR%\.env" exit /b 0
REM a key with nothing after "=" (comment lines skipped); findstr cannot be used: its $ misses LF-only lines
for /f "usebackq eol=# tokens=1,* delims==" %%a in ("%PROJECT_DIR%\.env") do if "%%b"=="" call :ENV_KEY %%a
set "S_6=PASS"
set "V_6=present, no key left empty"
if defined ENV_EMPTY_KEYS set "V_6=present; empty, optional in demo mode:%ENV_EMPTY_KEYS%"
exit /b 0
:ENV_KEY
set "ENV_EMPTY_KEYS=%ENV_EMPTY_KEYS% %~1"
exit /b 0
:ACT_6
if not exist "%PROJECT_DIR%\.env.example" (set "ACT_HINT=.env.example is not in the project; update the branch, then R" & exit /b 0)
echo [ACT]    Creating .env as a copy of .env.example ^(demo mode: PRICE_PROVIDER=mock, no keys needed^).
copy "%PROJECT_DIR%\.env.example" "%PROJECT_DIR%\.env" >nul
if not exist "%PROJECT_DIR%\.env" exit /b 0
set "ENV_CREATED=1"
call :CHECK_6
if defined ENV_EMPTY_KEYS echo [ACT]    Keys left empty, filled only when needed ^(docs/SETUP.md, section 4^):%ENV_EMPTY_KEYS%
if not defined ENV_EMPTY_KEYS echo [ACT]    No key is empty: every setting has a working value.
exit /b 0

REM ---------- 7. Project packages (required): pnpm install --frozen-lockfile at the repository root ----------
REM CHECK, with no state file of its own: node_modules holds pnpm's own markers (.modules.yaml and
REM .pnpm\lock.yaml, written by pnpm at the end of an install) and that lock is not older than
REM pnpm-lock.yaml; then TypeScript answers through pnpm exec.
:CHECK_7
set "S_7=FAIL"
set "V_7=no node_modules"
set "H_7=install pnpm, item 4, then R; or by hand: pnpm install --frozen-lockfile"
if not exist "%PROJECT_DIR%\node_modules\.modules.yaml" exit /b 0
set "V_7=node_modules has no pnpm lock marker"
if not exist "%PROJECT_DIR%\node_modules\.pnpm\lock.yaml" exit /b 0
set "V_7=installed, but Node.js is not on PATH, item 3"
where.exe node >nul 2>&1 || exit /b 0
pushd "%PROJECT_DIR%"
node -e "const f=require('fs');process.exit(f.statSync('node_modules/.pnpm/lock.yaml').mtimeMs+1000>=f.statSync('pnpm-lock.yaml').mtimeMs?0:1)" >nul 2>&1
set "LOCK_RC=%ERRORLEVEL%"
popd
set "V_7=pnpm-lock.yaml changed since the last install"
set "H_7=R runs pnpm install --frozen-lockfile"
if not "%LOCK_RC%"=="0" exit /b 0
pushd "%API_DIR%"
call pnpm exec tsc --version > "%TMPF%" 2>nul
set "TSC_RC=%ERRORLEVEL%"
popd
set "V_7=installed, but pnpm exec tsc did not answer"
if not "%TSC_RC%"=="0" exit /b 0
set "TSC_V="
call :READ_CLEAN TSC_V
if defined TSC_V set "TSC_V=%TSC_V:Version =%"
set "S_7=PASS"
set "V_7=installed, TypeScript %TSC_V%"
exit /b 0
:ACT_7
where.exe pnpm >nul 2>&1 || (set "ACT_HINT=install pnpm first, item 4, then R" & exit /b 0)
echo [ACT]    pnpm install --frozen-lockfile in the repository root; a few minutes the first time.
pushd "%PROJECT_DIR%"
call pnpm install --frozen-lockfile
set "INSTALL_RC=%ERRORLEVEL%"
popd
if not "%INSTALL_RC%"=="0" set "ACT_HINT=pnpm install failed, its message is above; check the network, then R"
exit /b 0

REM ---------- 8. better-sqlite3 native binary (required: the API's SQLite driver) ----------
:CHECK_8
set "S_8=FAIL"
set "V_8=not installed"
set "H_8=the project packages, item 7, then R"
if not exist "%API_DIR%\node_modules\better-sqlite3\package.json" exit /b 0
where.exe node >nul 2>&1 || exit /b 0
pushd "%API_DIR%"
node -e "new (require('better-sqlite3'))(':memory:').close();console.log(require('better-sqlite3/package.json').version)" > "%TMPF%" 2>nul
set "SQL_RC=%ERRORLEVEL%"
popd
set "V_8=installed, but the native binary does not load"
set "H_8=R rebuilds it; if that fails, choose optional item 12, the C++ build tools, then R"
if not "%SQL_RC%"=="0" exit /b 0
set "SQL_V="
call :READ_CLEAN SQL_V
set "S_8=PASS"
set "V_8=better-sqlite3 %SQL_V%, the native binary loads"
exit /b 0
:ACT_8
where.exe pnpm >nul 2>&1 || (set "ACT_HINT=install pnpm first, item 4, then R" & exit /b 0)
if not exist "%API_DIR%\node_modules\better-sqlite3\package.json" (set "ACT_HINT=install the project packages first, item 7, then R" & exit /b 0)
echo [ACT]    pnpm rebuild better-sqlite3 for the API ^(a prebuilt binary, or a compile when none exists^).
pushd "%PROJECT_DIR%"
call pnpm --filter @grocery/api rebuild better-sqlite3
set "REBUILD_RC=%ERRORLEVEL%"
popd
if not "%REBUILD_RC%"=="0" set "ACT_HINT=the rebuild failed; choose optional item 12, the C++ build tools, then R"
exit /b 0

REM ---------- 9. Playwright Chromium (required: the e2e tests run in it) ----------
:CHECK_9
set "S_9=FAIL"
set "V_9=@playwright/test is not installed"
set "H_9=the project packages, item 7, then R"
if not exist "%E2E_DIR%\node_modules\@playwright\test\package.json" exit /b 0
where.exe node >nul 2>&1 || exit /b 0
pushd "%E2E_DIR%"
node -e "const p=require('@playwright/test').chromium.executablePath();const v=require('@playwright/test/package.json').version;console.log(require('fs').existsSync(p)?'Playwright '+v+', Chromium present':'missing')" > "%TMPF%" 2>nul
popd
set "PW_R="
call :READ_CLEAN PW_R
set "V_9=Chromium for this Playwright version is not downloaded"
set "H_9=R downloads it, about 150 MB; or by hand: pnpm --filter @grocery/e2e exec playwright install chromium"
if not defined PW_R exit /b 0
if "%PW_R%"=="missing" exit /b 0
set "S_9=PASS"
set "V_9=%PW_R%"
exit /b 0
:ACT_9
where.exe pnpm >nul 2>&1 || (set "ACT_HINT=install pnpm first, item 4, then R" & exit /b 0)
echo [ACT]    pnpm --filter @grocery/e2e exec playwright install chromium; about 150 MB, once.
pushd "%PROJECT_DIR%"
call pnpm --filter @grocery/e2e exec playwright install chromium
set "PW_RC=%ERRORLEVEL%"
popd
if not "%PW_RC%"=="0" set "ACT_HINT=the download failed, its message is above; check the network, then R"
exit /b 0

REM ---------- 10. Commit hooks and the secret scan (required) ----------
REM CHECK: core.hooksPath is the tracked hooks folder, and the hygiene script's quick mode passes on
REM README.md (it needs Git Bash and gitleaks, so a pass proves the hook can scan).
:CHECK_10
set "S_10=FAIL"
set "V_10=core.hooksPath is not scripts/git-hooks"
set "H_10=R sets it; or by hand: bash scripts/install-hooks.sh"
set "HOOKS="
git -C "%PROJECT_DIR%" config core.hooksPath > "%TMPF%" 2>nul
set /p HOOKS=<"%TMPF%"
if not "%HOOKS%"=="scripts/git-hooks" exit /b 0
call :FIND_BASH
set "V_10=hooks set; Git Bash was not found next to git.exe"
set "H_10=reinstall Git for Windows with Git Bash, then R"
if not defined GIT_BASH exit /b 0
pushd "%PROJECT_DIR%"
"%GIT_BASH%" scripts/hygiene.sh --files README.md > "%TMPF%" 2>&1
set "SCAN_RC=%ERRORLEVEL%"
popd
set "V_10=hooks set; the quick secret scan of README.md failed"
set "H_10=gitleaks, item 5, then R; if gitleaks passes, run bash scripts/hygiene.sh --files README.md and tell the agent"
if not "%SCAN_RC%"=="0" exit /b 0
set "S_10=PASS"
set "V_10=hooks set, the secret scan works"
exit /b 0
:ACT_10
if "%HOOKS%"=="scripts/git-hooks" echo [ACT]    core.hooksPath is already scripts/git-hooks, so it is not set again; the scan is what fails.& exit /b 0
call :FIND_BASH
if not defined GIT_BASH (set "ACT_HINT=Git Bash was not found next to git.exe; reinstall Git for Windows, then R" & exit /b 0)
echo [ACT]    bash scripts/install-hooks.sh, for this clone only.
pushd "%PROJECT_DIR%"
"%GIT_BASH%" scripts/install-hooks.sh
set "HOOK_RC=%ERRORLEVEL%"
popd
if not "%HOOK_RC%"=="0" set "ACT_HINT=is %PROJECT_DIR% a git clone? Run the script from inside the clone"
exit /b 0

REM ---------- 11. Demo database (required): created in demo mode; a real database is never touched ----------
REM The path comes from .env (DATABASE_PATH, relative to apps\api). A database with real price-source data
REM (store-sync markers, cached prices, a real-size branch list) passes as "left alone", and so does a
REM .env set to real prices: the demo setup would replace real stores.
:CHECK_11
set "S_11=FAIL"
set "V_11=no .env to read DATABASE_PATH from"
set "H_11=.env, item 6, then R"
if not exist "%PROJECT_DIR%\.env" exit /b 0
set "DB_PATH=./data/grocery.db"
set "DB_PROVIDER=mock"
for /f "usebackq eol=# tokens=1,* delims==" %%a in ("%PROJECT_DIR%\.env") do call :ENV_READ "%%a" "%%b"
if "%DB_PATH%"==":memory:" set "S_11=PASS" & set "V_11=DATABASE_PATH=:memory:, nothing to create" & exit /b 0
if /i not "%DB_PROVIDER%"=="mock" set "S_11=PASS" & set "V_11=PRICE_PROVIDER=%DB_PROVIDER% in .env: real mode, the database is left alone" & exit /b 0
set "DB_FILE=%DB_PATH:/=\%"
if not "%DB_FILE:~1,1%"==":" set "DB_FILE=%API_DIR%\%DB_FILE%"
set "V_11=%DB_PATH% does not exist"
set "H_11=R creates it: pnpm db:setup in demo mode"
if not exist "%DB_FILE%" exit /b 0
set "V_11=%DB_PATH% exists, but it cannot be read: the native binary, item 8"
set "H_11=item 8, then R"
if not "%S_8%"=="PASS" exit /b 0
pushd "%API_DIR%"
node -e "const D=require('better-sqlite3');let db;try{db=new D(process.argv[1],{readonly:true,fileMustExist:true})}catch(e){console.log('cannot be opened');process.exit(2)}const t=new Set(db.prepare('select name from sqlite_master where type=?').pluck().all('table'));const n=(q,...a)=>db.prepare(q).pluck().get(...a);const miss=['schema_migrations','chains','stores','products'].filter(x=>!t.has(x));const stores=t.has('stores')?n('select count(*) from stores'):0;const real=(t.has('sync_state')?n('select count(*) from sync_state where key like ?','stores_synced_at%%'):0)+(t.has('price_cache')?n('select count(*) from price_cache'):0);if(real||stores>200){console.log('real data');process.exit(3)}if(miss.length){console.log('missing tables '+miss.join(' '));process.exit(1)}console.log(stores+' demo stores, '+n('select count(*) from schema_migrations')+' migrations')" "%DB_FILE%" > "%TMPF%" 2>nul
set "DB_RC=%ERRORLEVEL%"
popd
set "DB_R="
call :READ_CLEAN DB_R
if "%DB_RC%"=="3" set "S_11=PASS" & set "V_11=real database present, left alone" & exit /b 0
set "V_11=%DB_PATH%: %DB_R%"
set "H_11=R runs pnpm db:setup in demo mode, which adds what is missing"
if not "%DB_RC%"=="0" exit /b 0
set "S_11=PASS"
set "V_11=%DB_PATH%, %DB_R%"
exit /b 0
:ENV_READ
if /i "%~1"=="DATABASE_PATH" set "DB_PATH=%~2"
if /i "%~1"=="PRICE_PROVIDER" set "DB_PROVIDER=%~2"
exit /b 0
:ACT_11
where.exe pnpm >nul 2>&1 || (set "ACT_HINT=install pnpm first, item 4, then R" & exit /b 0)
if not "%S_8%"=="PASS" (set "ACT_HINT=the native binary first, item 8, then R" & exit /b 0)
echo [ACT]    pnpm db:setup in demo mode ^(PRICE_PROVIDER=mock^): creates the file, runs the migrations, seeds demo data.
setlocal
set "PRICE_PROVIDER=mock"
pushd "%PROJECT_DIR%"
call pnpm db:setup
popd
endlocal
exit /b 0

REM ---------- 12. Visual Studio C++ build tools + Windows SDK (optional: only for item 8 without a prebuilt binary) ----------
:CHECK_12
set "S_12=FAIL"
set "V_12=no Visual Studio found"
set "H_12=install Visual Studio Build Tools with Desktop development with C++ and the Windows 11 SDK"
set "VS_PATH="
set "VS_NAME="
set "VC_VER="
if not exist "%VSWHERE%" exit /b 0
"%VSWHERE%" -latest -products * -property installationPath > "%TMPF%" 2>nul
set /p VS_PATH=<"%TMPF%"
if not defined VS_PATH exit /b 0
"%VSWHERE%" -latest -products * -property displayName > "%TMPF%" 2>nul
call :READ_CLEAN VS_NAME
set "V_12=%VS_NAME% without the C++ tools"
set "H_12=open the Visual Studio Installer, Modify, and tick MSVC x64/x86 build tools and the Windows 11 SDK"
"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationVersion > "%TMPF%" 2>nul
call :READ_CLEAN VC_VER
if not defined VC_VER exit /b 0
set "V_12=%VS_NAME% %VC_VER% with the C++ tools, but no Windows SDK"
if not exist "%SDK_INCLUDE%\" exit /b 0
set "S_12=PASS"
set "V_12=%VS_NAME% %VC_VER%, C++ tools and Windows SDK"
exit /b 0
:ACT_12
if defined VS_PATH goto :ACT_12_MODIFY
call :NEED_WINGET_ADMIN || exit /b 0
set "ACT_ROUTE=winget"
echo [ACT]    Installing Visual Studio Build Tools 2022 with the C++ tools and the Windows 11 SDK, 2-3 GB.
set "WG_T=%WG_TIMEOUT_LONG%"
call :WINGET Microsoft.VisualStudio.2022.BuildTools --override "--passive --wait --norestart --add Microsoft.VisualStudio.Workload.VCTools %VS_COMPONENTS%"
exit /b 0
:ACT_12_MODIFY
if "%ACCOUNT%"=="standard" goto :NEED_ADMIN_NO
set "ACT_ROUTE=VS Installer"
echo [ACT]    Adding the C++ tools and the Windows 11 SDK to %VS_NAME%, 2-3 GB; approve the Windows prompt.
"%VS_INSTALLER%\setup.exe" modify --installPath "%VS_PATH%" %VS_COMPONENTS% --passive --wait --norestart
if errorlevel 1 echo [ACT]    The Visual Studio Installer ended with code %ERRORLEVEL%; the verify step decides.
exit /b 0

REM ---------- 13. Docker Desktop (optional: only the docker CI job and docker compose need it) ----------
:CHECK_13
set "S_13=FAIL"
set "V_13=not found"
set "H_13=install Docker Desktop from docker.com, then sign out and in again"
where.exe docker >nul 2>&1 && goto :CHECK_13_VERSION
if exist "%ProgramFiles%\Docker\Docker\resources\bin\docker.exe" set "PATH=%PATH%;%ProgramFiles%\Docker\Docker\resources\bin"
where.exe docker >nul 2>&1 || exit /b 0
:CHECK_13_VERSION
docker --version > "%TMPF%" 2>nul
set "V_13=found"
call :READ_CLEAN V_13
set "S_13=PASS"
exit /b 0
:ACT_13
call :NEED_WINGET_ADMIN || exit /b 0
set "ACT_ROUTE=winget"
set "WG_T=%WG_TIMEOUT_LONG%"
call :WINGET Docker.DockerDesktop
exit /b 0

REM ---------- 14. Production build and API smoke check (optional) ----------
REM CHECK: the API bundle and the web build exist, and the bundle boots: node dist/main.js on a free port
REM the system hands out (never 4010) with DATABASE_PATH=:memory:, answers /v1/health, and is stopped.
:CHECK_14
set "S_14=FAIL"
set "V_14=not built"
set "H_14=choose 14; or by hand: pnpm -r build"
if not exist "%API_DIR%\dist\main.js" exit /b 0
if not exist "%PROJECT_DIR%\apps\web\.next\BUILD_ID" exit /b 0
where.exe node >nul 2>&1 || exit /b 0
pushd "%API_DIR%"
node -e "const {spawn}=require('child_process');const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>{if(p===4010){console.log('port 4010 refused');process.exit(1)}const c=spawn(process.execPath,['dist/main.js'],{env:{...process.env,PORT:String(p),HOST:'127.0.0.1',DATABASE_PATH:':memory:',PRICE_PROVIDER:'mock',REFRESH_ENABLED:'false',STORE_SYNC_ENABLED:'false',TRANSPARENCY_ENABLED:'false',DB_BACKUP_ENABLED:'false',NODE_ENV:'development'},stdio:'ignore'});let n=0;const t=setInterval(async()=>{n++;try{const r=await fetch('http://127.0.0.1:'+p+'/v1/health');if(r.ok){clearInterval(t);c.kill();console.log('built; the API answered /v1/health on :memory: at port '+p+' and was stopped');process.exit(0)}}catch(e){}if(n>=40){clearInterval(t);c.kill();console.log('built, but the API did not answer /v1/health in 20 s');process.exit(1)}},500)})})" > "%TMPF%" 2>nul
set "SMOKE_RC=%ERRORLEVEL%"
popd
set "V_14=built, but the smoke check did not run"
call :READ_CLEAN V_14
set "H_14=choose 14 to build again; if it still fails, run pnpm -r build and tell the agent"
if not "%SMOKE_RC%"=="0" exit /b 0
set "S_14=PASS"
exit /b 0
:ACT_14
where.exe pnpm >nul 2>&1 || (set "ACT_HINT=install pnpm first, item 4, then R" & exit /b 0)
echo [ACT]    pnpm -r build; a few minutes and about 2 GB of memory: close other heavy programs.
pushd "%PROJECT_DIR%"
call pnpm -r build
set "BUILD_RC=%ERRORLEVEL%"
popd
if not "%BUILD_RC%"=="0" set "ACT_HINT=the build failed, its message is above; tell the agent"
exit /b 0

REM ==================================================================================================
REM THE BRANCH STEP: fetch --prune, every branch in a numbered list, Enter keeps the current one; the
REM chosen branch is checked out (a tracking branch for one only on origin) and fast-forwarded; a dirty
REM tracked tree refuses the switch.
REM ==================================================================================================
:CHECK_BRANCH
set "V_BRANCH=not a git clone"
set "BRANCH="
set "HEAD_ID="
git -C "%PROJECT_DIR%" rev-parse --abbrev-ref HEAD > "%TMPF%" 2>nul || exit /b 0
set /p BRANCH=<"%TMPF%"
git -C "%PROJECT_DIR%" log -1 --format=%%h > "%TMPF%" 2>nul
set /p HEAD_ID=<"%TMPF%"
set "V_BRANCH=branch %BRANCH% at %HEAD_ID%"
exit /b 0

:CHOOSE_BRANCH
set "BR_HINT="
git -C "%PROJECT_DIR%" rev-parse --is-inside-work-tree >nul 2>&1 || (set "BR_HINT=%PROJECT_DIR% is not a git clone; run the script from inside the clone." & exit /b 0)
echo [ABOUT TO] Fetch origin and drop branches deleted there ^(git fetch --prune^).
git -C "%PROJECT_DIR%" fetch --prune origin
if errorlevel 1 echo [NOTE] The fetch failed; the list shows what this clone already knew. If a GitHub sign-in opened, finish it and try again.
if not errorlevel 1 echo [DONE] Fetched.
call :CHECK_BRANCH
set "BR_COUNT=0"
echo.
echo   #    Branch                               Last commit          Where
echo   ---  -----------------------------------  -------------------  --------------
set "BR_FMT=%%(refname:short)|%%(objectname:short)|%%(committerdate:short)"
git -C "%PROJECT_DIR%" for-each-ref "--format=%BR_FMT%" refs/heads > "%TMPF%" 2>nul
for /f "usebackq tokens=1-3 delims=|" %%a in ("%TMPF%") do call :ADD_BRANCH "%%a" "%%b" "%%c" local
git -C "%PROJECT_DIR%" for-each-ref "--format=%BR_FMT%" refs/remotes/origin > "%TMPF%" 2>nul
for /f "usebackq tokens=1-3 delims=|" %%a in ("%TMPF%") do call :ADD_BRANCH "%%a" "%%b" "%%c" remote
echo   * = the current branch
echo.
if "%BR_COUNT%"=="0" (set "BR_HINT=no branch was found; check the clone with the agent." & exit /b 0)
set "BR_PICK="
set /p "BR_PICK=  Branch number, or Enter to keep %BRANCH%: "
if not defined BR_PICK goto :BRANCH_KEEP
set "BR_PICK=%BR_PICK:"=%"
set "BR_NAME="
set "BR_KIND="
for /l %%i in (1,1,%BR_COUNT%) do if "%%i"=="%BR_PICK%" call set "BR_NAME=%%BR_%%i%%" & call set "BR_KIND=%%BRK_%%i%%"
if not defined BR_NAME echo [SKIPPED] "%BR_PICK%" is not a number in the list; the branch stays %BRANCH%.& exit /b 0
if "%BR_KIND%"=="local" if "%BR_NAME%"=="%BRANCH%" goto :BRANCH_KEEP
git -C "%PROJECT_DIR%" status --porcelain --untracked-files=no > "%TMPF%" 2>nul
set "BR_DIRTY="
for %%F in ("%TMPF%") do if %%~zF GTR 0 set "BR_DIRTY=1"
if defined BR_DIRTY goto :BRANCH_DIRTY
echo [ABOUT TO] Check out %BR_NAME%.
if "%BR_KIND%"=="remote" goto :BRANCH_TRACK
git -C "%PROJECT_DIR%" switch "%BR_NAME%"
if errorlevel 1 (set "BR_HINT=git could not switch to %BR_NAME%; its message is above. Tell the agent." & exit /b 0)
goto :BRANCH_SWITCHED
:BRANCH_TRACK
git -C "%PROJECT_DIR%" switch --track "origin/%BR_NAME%"
if errorlevel 1 (set "BR_HINT=git could not make a local %BR_NAME% from origin; its message is above. Tell the agent." & exit /b 0)
:BRANCH_SWITCHED
echo [DONE] On %BR_NAME%.
goto :BRANCH_PULL
:BRANCH_KEEP
echo [KEPT] The branch stays %BRANCH%.
:BRANCH_PULL
echo [ABOUT TO] Fast-forward it from origin ^(git pull --ff-only; nothing is overwritten^).
git -C "%PROJECT_DIR%" pull --ff-only
if errorlevel 1 (set "BR_HINT=the pull did not fast-forward: local changes or a diverged branch. Tell the agent; do not force anything." & exit /b 0)
echo [SUCCESS] Up to date with origin.
exit /b 0
:BRANCH_DIRTY
echo [REFUSED] The working tree has uncommitted changes, so the branch is not switched ^(it stays %BRANCH%^).
git -C "%PROJECT_DIR%" status --short --untracked-files=no
set "BR_HINT=commit or put aside the changes listed above, ask the agent, then choose the branch again."
exit /b 0

:ADD_BRANCH
REM %1 = the ref's short name, %2 = its short hash, %3 = its date, %4 = local or remote.
set "AB_NAME=%~1"
set "AB_KIND=%~4"
if "%AB_KIND%"=="local" goto :ADD_BRANCH_KEEP
if "%AB_NAME%"=="origin" exit /b 0
if "%AB_NAME%"=="origin/HEAD" exit /b 0
set "AB_NAME=%AB_NAME:~7%"
git -C "%PROJECT_DIR%" show-ref --verify --quiet "refs/heads/%AB_NAME%" && exit /b 0
:ADD_BRANCH_KEEP
set /a BR_COUNT+=1
set "BR_%BR_COUNT%=%AB_NAME%"
set "BRK_%BR_COUNT%=%AB_KIND%"
set "AB_MARK= "
if "%AB_KIND%"=="local" if "%AB_NAME%"=="%BRANCH%" set "AB_MARK=*"
set "AB_NUM=%BR_COUNT%   "
set "AB_PAD=%AB_MARK% %AB_NAME%                                     "
set "AB_WHEN=%~2 %~3                    "
set "AB_WHERE=local"
if "%AB_KIND%"=="remote" set "AB_WHERE=on origin only"
echo   %AB_NUM:~0,3%  %AB_PAD:~0,35%  %AB_WHEN:~0,19%  %AB_WHERE%
exit /b 0
