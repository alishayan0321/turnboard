@echo off
cd /d "%~dp0"
echo Starting Turnboard on http://127.0.0.1:8123
start "" cmd /c "timeout /t 1 >nul & start http://127.0.0.1:8123"
node server.js
