@echo off
setlocal
echo [1/4] Checking folder permissions...
icacls "D:\Projects antigravity" /grant "%USERNAME%:(OI)(CI)M" /Q >nul 2>nul
echo [2/4] Stopping old server on port 3001 (if running)...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":3001 " ^| findstr "LISTENING"') do taskkill /F /PID %%a >nul 2>nul
echo [3/4] Syncing backend, frontend bundle, and discord.js modules...
robocopy "C:\Users\vpyle\.gemini\antigravity\scratch\rust-companion\backend\src" "D:\Projects antigravity\rust-companion\backend\src" /MIR /NFL /NDL /NJH /NJS
robocopy "C:\Users\vpyle\.gemini\antigravity\scratch\rust-companion\frontend\dist" "D:\Projects antigravity\rust-companion\frontend\dist" /MIR /NFL /NDL /NJH /NJS
robocopy "C:\Users\vpyle\.gemini\antigravity\scratch\rust-companion\frontend\src" "D:\Projects antigravity\rust-companion\frontend\src" /MIR /NFL /NDL /NJH /NJS
robocopy "C:\Users\vpyle\.gemini\antigravity\scratch\rust-companion\frontend\public" "D:\Projects antigravity\rust-companion\frontend\public" /MIR /NFL /NDL /NJH /NJS
robocopy "C:\Users\vpyle\.gemini\antigravity\scratch\rust-companion\backend\node_modules" "D:\Projects antigravity\rust-companion\backend\node_modules" /E /XO /NFL /NDL /NJH /NJS
copy /Y "C:\Users\vpyle\.gemini\antigravity\scratch\rust-companion\backend\package.json" "D:\Projects antigravity\rust-companion\backend\package.json" >nul
copy /Y "C:\Users\vpyle\.gemini\antigravity\scratch\rust-companion\backend\.env.example" "D:\Projects antigravity\rust-companion\backend\.env.example" >nul
copy /Y "C:\Users\vpyle\.gemini\antigravity\scratch\rust-companion\frontend\index.html" "D:\Projects antigravity\rust-companion\frontend\index.html" >nul
copy /Y "C:\Users\vpyle\.gemini\antigravity\scratch\rust-companion\README.md" "D:\Projects antigravity\rust-companion\README.md" >nul
copy /Y "C:\Users\vpyle\.gemini\antigravity\scratch\rust-companion\start-demo.bat" "D:\Projects antigravity\rust-companion\start-demo.bat" >nul
echo [4/4] Starting updated Rust+ Companion...
call "D:\Projects antigravity\rust-companion\start-demo.bat"
