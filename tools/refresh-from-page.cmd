@echo off
rem Started by the planner page's "Refresh prices" button (see tools\page_buttons.py).
title POE2 Exchange Planner - refreshing prices
cd /d "%~dp0.."
python -I tools\fetch_prices.py --hours 3
set rc=%errorlevel%
echo.
if not "%rc%"=="0" (
  echo Something went wrong: see the message above.
  pause
  exit /b %rc%
)
echo Done. The planner page picks up the new prices by itself. This window closes in a few seconds.
timeout /t 6 >nul
