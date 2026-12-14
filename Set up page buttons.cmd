@echo off
rem Lets the planner page's "Refresh prices" and "Open folder" buttons work. Run once.
cd /d "%~dp0"
python -I tools\page_buttons.py install
echo.
pause
