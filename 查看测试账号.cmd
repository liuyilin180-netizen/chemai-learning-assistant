@echo off
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0chemai-portfolio\scripts\Show-TestAccounts.ps1"
pause
