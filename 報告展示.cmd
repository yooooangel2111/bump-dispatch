@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 24 or newer is required.
  pause
  exit /b 1
)
node -e "if(Number(process.versions.node.split('.')[0])<24)process.exit(1)"
if errorlevel 1 exit /b 1
set "PORT=3001"
set "PRESENTATION_DB_PATH=%~dp0data\presentation.sqlite"
echo Open http://127.0.0.1:3001/presentation
node scripts/start-presentation.js
if errorlevel 1 pause
endlocal
