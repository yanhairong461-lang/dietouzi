@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动【来一局 · 3D 叠骰子】...
start "" "http://localhost:3080"
node server.js
pause
