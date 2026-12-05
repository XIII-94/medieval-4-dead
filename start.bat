@echo off
title Medieval 4 Dead Server
cd /d "%~dp0"
if not exist "node_modules" (
  echo Installing dependencies...
  call npm install
)
echo Starting server at http://localhost:3000 ...
call npm start
pause
