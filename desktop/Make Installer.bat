@echo off
rem Double-click to build the installer to give other PCs: dist\Garment ERP Setup 1.0.0.exe
cd /d "%~dp0"
echo Building the Garment ERP installer...
call npm install --no-audit --no-fund || goto :fail
call npm run dist || goto :fail
echo.
echo Done. The installer is in: %~dp0dist
explorer "%~dp0dist"
pause
exit /b 0

:fail
echo.
echo The build failed - see the messages above.
pause
exit /b 1
