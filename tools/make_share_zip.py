#!/usr/bin/env python3
"""Make share/POE2-Exchange-Planner.zip: the planner for a friend to run on their own PC.

It holds the built page with the current prices, the double-click .cmd files, the Python scripts they run,
and READ ME FIRST.txt. It leaves out everything personal or only needed for development: tests and their
screenshot crops, the downloaded-hours cache, the refresh log, the source files and the game-file tools.
Run build.py (and a price refresh) first.
"""
import datetime as dt
import os
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'share', 'POE2-Exchange-Planner.zip')
FILES = ['poe2-exchange-planner.html', 'prices.js', 'history.js', 'stamp.js',
         'Refresh prices.cmd', 'Set up page buttons.cmd', 'Remove page buttons.cmd',
         'Turn on auto refresh.cmd', 'Turn off auto refresh.cmd',
         'tools/fetch_prices.py', 'tools/auto_refresh.py', 'tools/page_buttons.py', 'tools/refresh-from-page.cmd']

README = """POE2 Exchange Planner
=====================

Finds the cheapest way through the Currency Exchange to pay for an item, forecasts where prices are
heading, and works out whether items are worth buying to salvage.

Start
-----
1. Unzip this folder anywhere you like (not inside Program Files).
2. Double-click poe2-exchange-planner.html. It opens in your browser. It already has prices
   from {when}, so it works straight away.

Fresh prices (needs Python 3, free)
-----------------------------------
- Install Python from python.org (tick "Add python.exe to PATH"), or "Python 3" from the Microsoft Store.
- Double-click "Refresh prices.cmd". The first run downloads a week of history (about 20 MB, a few
  minutes); later runs take seconds. An open page picks up the new prices by itself.
- Optional: "Set up page buttons.cmd" makes the page's Refresh prices and Open folder buttons work.
  "Turn on auto refresh.cmd" refreshes every hour in the background without a window.
  "Remove page buttons.cmd" and "Turn off auto refresh.cmd" undo those.

Privacy
-------
Nothing you enter leaves your PC: the page keeps your currency, screenshots' numbers and settings in your
own browser. The only thing downloaded is the game's own public Currency Exchange history
(web.poecdn.com). Windows may warn about running files that came from the internet: the .cmd files only
run the Python scripts in the tools folder, which you can open and read.
"""


def main():
    missing = [f for f in FILES if not os.path.exists(os.path.join(ROOT, f))]
    if missing:
        sys.exit('Missing: ' + ', '.join(missing) + '. Run build.py and a price refresh first.')
    when = os.path.getmtime(os.path.join(ROOT, 'prices.js'))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with zipfile.ZipFile(OUT + '.tmp', 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for f in FILES:
            z.write(os.path.join(ROOT, f), 'POE2 Exchange Planner/' + f)
        text = README.format(when=dt.datetime.fromtimestamp(when).strftime('%d %b %Y, %H:%M'))
        z.writestr('POE2 Exchange Planner/READ ME FIRST.txt', text.replace('\n', '\r\n'))
    os.replace(OUT + '.tmp', OUT)
    print(f'{OUT} ({os.path.getsize(OUT) // 1024} KB)')


if __name__ == '__main__':
    main()
