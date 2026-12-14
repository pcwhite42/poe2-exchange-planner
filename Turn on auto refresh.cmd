@echo off
rem Downloads new prices by themselves once an hour (27 minutes past), with no window. See tools\auto_refresh.py.
cd /d "%~dp0"
python -I tools\auto_refresh.py on
echo.
pause
