@echo off
rem Stops the hourly automatic price download.
cd /d "%~dp0"
python -I tools\auto_refresh.py off
echo.
pause
