@echo off
setlocal
title Rust+ Companion Server

set "LOCAL_NODE=%~dp0.node"
set "SCRATCH_NODE=C:\Users\vpyle\.gemini\antigravity\scratch\.tools\node-v26.14.0-win-x64"

if exist "%LOCAL_NODE%\node.exe" (
  set "PATH=%LOCAL_NODE%;%PATH%"
) else if exist "%SCRATCH_NODE%\node.exe" (
  set "PATH=%SCRATCH_NODE%;%PATH%"
)

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found. Install Node.js LTS from https://nodejs.org/
  pause
  exit /b 1
)

echo ==================================================
echo   Rust+ Companion (Steam API + SQLite Auth)...
echo ==================================================
set "PORT_FILE=%~dp0backend\data\active-port.txt"
start "" cmd /c "timeout /t 3 /nobreak >nul & (if exist ""%PORT_FILE%"" (set /p P=<""%PORT_FILE%"" & call start http://localhost:%%P%%/?v=%RANDOM%) else (start http://localhost:3003/?v=%RANDOM%))"
cd /d "%~dp0backend"
node src/index.js
pause
