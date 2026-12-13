@echo off
title LoL Nuzlocke Tracker (Style Splinter)
cd /d "%~dp0"
echo ======================================================
echo   Demarrage du LoL Nuzlocke Tracker...
echo ======================================================
echo.
start "" http://localhost:3456
node server/index.js
pause
