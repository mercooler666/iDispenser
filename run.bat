@echo off
chcp 65001 >nul
setlocal
title iDispenser - High-Speed File Dispenser
cd /d "%~dp0"

echo ====================================================
echo             iDispenser File Sharing Server
echo ====================================================
echo.

set "PORTABLE_NODE=%~dp0runtime\node"

rem 1) Portable Node.js downloaded earlier by this script
if exist "%PORTABLE_NODE%\node.exe" goto use_portable

rem 2) System-wide Node.js, if it is new enough (20.19+)
where node >nul 2>nul
if errorlevel 1 goto get_portable
node -e "const [a,b]=process.versions.node.split('.').map(Number); process.exit(a >= 22 || (a === 20 && b >= 19) ? 0 : 1)" >nul 2>nul
if errorlevel 1 (
    echo [INFO] Installed Node.js is older than 20.19, using a portable copy instead.
    goto get_portable
)
goto have_node

rem 3) Nothing usable: download portable Node.js into .\runtime (no installation, no admin rights)
:get_portable
echo [INFO] Node.js not found - downloading a portable copy into "runtime\node"...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\get-node.ps1" -Dest "%PORTABLE_NODE%"
if errorlevel 1 (
    echo [ERROR] Could not download Node.js. Check the internet connection
    echo         or install it manually from https://nodejs.org
    pause
    exit /b 1
)

:use_portable
set "PATH=%PORTABLE_NODE%;%PATH%"

:have_node
for /f "delims=" %%v in ('node -v') do echo [INFO] Using Node.js %%v

if not exist "bin" mkdir "bin"

rem Install runtime dependencies only when some are missing (e.g. first start or after an update)
node -e "for (const d of Object.keys(require('./package.json').dependencies)) require.resolve(d)" >nul 2>nul
if not errorlevel 1 goto deps_ok
echo [INFO] Installing dependencies...
call npm.cmd install --omit=dev --no-audit --no-fund --loglevel=error
if errorlevel 1 (
    echo [ERROR] Failed to install dependencies.
    pause
    exit /b 1
)
:deps_ok

if not defined IDISPENSER_NO_BROWSER start "" "http://localhost:5050"

echo [INFO] Starting iDispenser on http://localhost:5050 ...
echo [INFO] Press Ctrl+C to stop.
echo.
node server.js
if errorlevel 1 pause
