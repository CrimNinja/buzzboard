@echo off
title Buzzboard
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Buzzboard needs Node.js, a free one-time install.
  echo Opening the download page. Install it, then start Buzzboard again.
  start "" https://nodejs.org/en/download
  pause
  exit /b 1
)
node src\server.js %*
if errorlevel 1 pause
