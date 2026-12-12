@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Starting LiquidGlassWidget...
pnpm tauri dev
pause
