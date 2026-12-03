@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 24 or newer is required. Install Node.js, then run this file again.
  pause
  exit /b 1
)
node -e "if(Number(process.versions.node.split('.')[0])<24){console.error('Node.js 24 or newer is required. Current: '+process.version);process.exit(1)}"
if errorlevel 1 (
  pause
  exit /b 1
)
rem This launcher always uses loopback HTTP. It does not open LAN access.
set "HOST=127.0.0.1"
set "COOKIE_SECURE=0"
if not defined PORT set "PORT=3000"
echo Open http://127.0.0.1:%PORT% in your browser.
echo Keep this window open while using the site. Press Ctrl+C to stop.
node src/server.js
if errorlevel 1 pause
endlocal
