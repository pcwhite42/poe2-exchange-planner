@echo off
rem Downloads the last few hours of Currency Exchange trades (prices.js) and a week of history (history.js).
cd /d "%~dp0"
python -I tools\fetch_prices.py --hours 3
echo.
echo Done. An open planner page picks up the new prices within a minute (or press F5).
pause
