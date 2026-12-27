@echo off
title Family Budget
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22 or later is required: https://nodejs.org
  pause
  exit /b 1
)

echo Close this window to stop the application.
node server/index.js --open
if errorlevel 1 pause
