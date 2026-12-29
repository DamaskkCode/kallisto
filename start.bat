@echo off
chcp 65001 >nul
cd /d "%~dp0"

rem The app opens through a local server: on file:// Chrome does not show the
rem folder picker, and syncing with the Folders folder does not work.
rem A source checkout keeps the scripts next to this file; in the installed
rem build this file is copied to Kallisto-Browser.bat and the web runtime is
rem unpacked into resources\app.asar.unpacked.
set "APP_ROOT=%~dp0"
if exist "%~dp0resources\app.asar.unpacked\app-server.ps1" set "APP_ROOT=%~dp0resources\app.asar.unpacked\"
start "Whiteboard video server" /min powershell -NoProfile -ExecutionPolicy Bypass -File "%APP_ROOT%server.ps1"
start "Whiteboard app server" /min powershell -NoProfile -ExecutionPolicy Bypass -File "%APP_ROOT%app-server.ps1"
timeout /t 3 /nobreak >nul
start "" "http://127.0.0.1:47832/manager.html"
exit /b
