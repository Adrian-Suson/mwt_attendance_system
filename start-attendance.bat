@echo off
setlocal

cd /d "%~dp0"

echo Starting Attendance System frontend and backend...
echo.
call npm run dev

pause
