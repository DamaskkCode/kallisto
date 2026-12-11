@echo off
chcp 65001 >nul
cd /d "%~dp0"

rem Приложение открывается через локальный сервер: на file:// Chrome
rem не показывает окно выбора папки, и синхронизация с Folders не работает.
start "Whiteboard video server" /min powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1"
start "Whiteboard app server" /min powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0app-server.ps1"
timeout /t 3 /nobreak >nul
start "" "http://127.0.0.1:47832/manager.html"
exit /b
