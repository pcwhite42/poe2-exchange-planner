@echo off
rem Undoes "Set up page buttons.cmd".
cd /d "%~dp0"
python -I tools\page_buttons.py remove
echo.
pause
