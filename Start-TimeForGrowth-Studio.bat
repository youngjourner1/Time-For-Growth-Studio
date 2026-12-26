@echo off
title Time-For-Growth-Studio Desktop Host
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-desktop-host.ps1" %*
if errorlevel 1 (
  echo.
  echo Time-For-Growth-Studio exited with an error.
  pause
)
