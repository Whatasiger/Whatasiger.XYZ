@echo off
chcp 65001 >nul
title 动画评分编辑器
cd /d "%~dp0..\.."
node tools\score-editor\server.js
if errorlevel 1 pause
