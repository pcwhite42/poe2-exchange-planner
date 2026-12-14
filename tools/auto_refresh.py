#!/usr/bin/env python3
"""Turn the hourly automatic price refresh on or off.

GGG's exchange history gets one new file per hour, published a little after the hour ends. Asking
more often gets nothing new, and asking for an hour too early gets a "not found" answer that GGG's
network then keeps for a year. So the refresh runs once an hour, at 27 minutes past (the download
script itself never asks for an hour until 25 minutes after it ends).

It's a Windows scheduled task for your user, "POE2 Exchange Planner\\Refresh prices". It runs
pythonw (Python without a window), so nothing pops up while you play, and it only runs while you're
signed in to Windows. Each run adds one line to tools\\refresh.log.

    python -I tools/auto_refresh.py on      (or double-click "Turn on auto refresh.cmd")
    python -I tools/auto_refresh.py off     (or double-click "Turn off auto refresh.cmd")
    python -I tools/auto_refresh.py status

If you move this folder, turn it on again so the task points at the new place.
"""
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TASK = r'POE2 Exchange Planner\Refresh prices'
SCRIPT = os.path.join(ROOT, 'tools', 'fetch_prices.py')
LOG = os.path.join(ROOT, 'tools', 'refresh.log')


def pythonw():
    here = os.path.dirname(sys.executable)
    for name in ('pythonw.exe', 'pythonw3.exe'):
        path = os.path.join(here, name)
        if os.path.exists(path):
            return path
    sys.exit(f'Could not find pythonw.exe next to {sys.executable}.')


def on():
    # Windows caps this command at 261 characters: the log path is relative to the tool's folder.
    command = f'"{pythonw()}" -I "{SCRIPT}" --log tools/refresh.log'
    if len(command) > 261:
        sys.exit('The path to this folder is too long for a scheduled task. Move it somewhere shorter.')
    subprocess.run(['schtasks', '/Create', '/TN', TASK, '/SC', 'HOURLY', '/ST', '00:27', '/TR', command, '/F'],
                   check=True, stdout=subprocess.DEVNULL)
    print('Auto refresh is on: prices download by themselves at 27 minutes past every hour, with no window.')
    print('An open planner page picks them up within a minute. Each run adds a line to tools\\refresh.log.')
    status()


def off():
    r = subprocess.run(['schtasks', '/Delete', '/TN', TASK, '/F'], capture_output=True, text=True)
    print('Auto refresh is off.' if r.returncode == 0 else 'Auto refresh was already off.')


def status():
    r = subprocess.run(['schtasks', '/Query', '/TN', TASK, '/FO', 'LIST'], capture_output=True, text=True)
    if r.returncode != 0:
        print('Auto refresh is off.')
        return
    for line in r.stdout.splitlines():
        if line.split(':')[0].strip() in ('Next Run Time', 'Status'):
            print(line.strip())


if __name__ == '__main__':
    what = sys.argv[1] if len(sys.argv) > 1 else 'status'
    {'on': on, 'off': off, 'status': status}.get(what, lambda: sys.exit('Use: on | off | status'))()
