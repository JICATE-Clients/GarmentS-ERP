@echo off
rem Double-click to open Garment ERP as a desktop window (red unread count on the taskbar icon).
rem The first run downloads Electron once (a minute or two); later runs open straight away.
cd /d "%~dp0"
if not exist node_modules (
  echo Setting up the Garment ERP desktop app for the first time...
  call npm install --no-audit --no-fund || goto :fail
)
call npm start
exit /b 0

:fail
echo.
echo Could not set up the desktop app. Is Node.js installed? https://nodejs.org
pause
exit /b 1
