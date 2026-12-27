@echo off
setlocal
cd /d "%~dp0"
node --version >nul 2>&1
if errorlevel 1 (
  echo Node.js is required. Please install Node.js first.
  pause
  exit /b 1
)
if not defined NEROLI_PORT set "NEROLI_PORT=43218"
echo Casa Neroli   http://127.0.0.1:%NEROLI_PORT%/
echo Keep this window open while you explore. Ctrl+C stops the local server.
node server.mjs
if errorlevel 1 pause
endlocal