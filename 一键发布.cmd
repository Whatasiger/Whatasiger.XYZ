@echo off
chcp 65001 >nul
title 一键发布
cd /d "%~dp0"
node tools\release.js %*
echo.
pause
