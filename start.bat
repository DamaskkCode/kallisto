@echo off
chcp 65001 >nul
cd /d "%~dp0"

rem The app opens through a local server: on file:// Chrome does not show the
rem folder picker, and syncing with the Folders folder does not work.
start "Whiteboard video server" /min powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1"
start "Whiteboard app server" /min powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0app-server.ps1"
timeout /t 3 /nobreak >nul
start "" "http://127.0.0.1:47832/manager.html"
exit /b