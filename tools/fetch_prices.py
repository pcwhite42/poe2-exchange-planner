#!/usr/bin/env python3
"""Download recent Currency Exchange history and write prices.js next to the planner page.

Source: GGG's public hourly Currency Exchange history for PoE2,
    https://web.poecdn.com/api/currency-exchange/poe2/<hour>
where <hour> is a Unix time on the hour (UTC). Each file covers that hour and lists, for every pair
of items traded in every league: how many of each side changed hands, the lowest and highest ratio
seen, and the lowest and highest stock on offer. The current hour is never available.

Careful: asking for an hour that isn't published yet gets a "404 not found" that GGG's network
caches for a year. So this script only asks for an hour once it has been over for HOLD_OFF minutes,
and keeps every hour it has downloaded in tools/cache/ (finished hours never change).

Usage (from the planner folder):  python -I tools/fetch_prices.py [--hours 3] [--history-hours 168]
Writes two files the page loads with plain <script> tags (that works for a page opened from disk,
which can't download data from the web itself):
  prices.js   window.POE2_PRICES  - the last few hours in full detail, for planning routes
  history.js  window.POE2_HISTORY - how much of each pair traded, hour by hour, for the last week,
                                    for the price outlook
  stamp.js    window.POE2_STAMP   - just the time of this refresh, so a hosted page can check for news cheaply
The first run downloads a week of hours (about 170 files, 20 MB) and takes a few minutes. Later runs
only download the hours that are new since last time.
No personal details are sent: the only header added is a generic User-Agent.
"""
import argparse
import datetime as dt
import gzip
import json
import os
import sys
import time
import urllib.error
import urllib.request

FEED = 'https://web.poecdn.com/api/currency-exchange/poe2/{}'
USER_AGENT = 'poe2-exchange-planner/0.1'
HOUR = 3600
HOLD_OFF = 25 * 60          # seconds to wait after an hour ends before asking for it
KEEP_CACHE = 9 * 24 * HOUR  # delete cached hours older than this
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, 'tools', 'cache')


def latest_safe_hour(now):
    """The newest hour that ended at least HOLD_OFF seconds ago."""
    h = (int(now) // HOUR) * HOUR - HOUR      # the hour that ended at the last :00
    while now < h + HOUR + HOLD_OFF:
        h -= HOUR
    return h


def get_hour(h):
    """One hour of history: from the cache if we have it, else from GGG. None if not published."""
    path = os.path.join(CACHE, f'{h}.json.gz')
    if os.path.exists(path):
        with gzip.open(path, 'rt', encoding='utf-8') as f:
            return json.load(f)
    time.sleep(0.25)        # be gentle: a short pause before every real download
    req = urllib.request.Request(FEED.format(h), headers={'User-Agent': USER_AGENT, 'Accept-Encoding': 'gzip'})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read()
            if r.headers.get('Content-Encoding') == 'gzip':
                raw = gzip.decompress(raw)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise
    data = json.loads(raw.decode('utf-8'))
    if not data.get('markets'):
        return None
    os.makedirs(CACHE, exist_ok=True)
    with gzip.open(path, 'wt', encoding='utf-8') as f:
        json.dump(data, f)
    return data


def prune_cache(now):
    if not os.path.isdir(CACHE):
        return
    for name in os.listdir(CACHE):
        stem = name.split('.')[0]
        if stem.isdigit() and int(stem) < now - KEEP_CACHE:
            os.remove(os.path.join(CACHE, name))


def public(league):
    return '(PL' not in league      # private leagues


def write_js(path, var, obj, note):
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        f.write(f'/* Written by tools/fetch_prices.py. {note} */\n')
        f.write(f'window.{var} = ')
        json.dump(obj, f, separators=(',', ':'))
        f.write(';\n')
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--hours', type=int, default=3, help='how many recent hours to plan with (1-12)')
    ap.add_argument('--history-hours', type=int, default=168,
                    help='how many hours of history to keep for the price outlook (0-336, 0 = none)')
    ap.add_argument('--out', default=os.path.join(ROOT, 'prices.js'))
    ap.add_argument('--history-out', default=os.path.join(ROOT, 'history.js'))
    ap.add_argument('--log', help='also add a one-line result to this file (used by the hourly auto refresh)')
    args = ap.parse_args()
    if args.log:
        return logged(args)
    return run(args)


def logged(args):
    """Run, and keep a short log: the hourly auto refresh runs without a window, so it can't show errors."""
    stamp = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%d %H:%M UTC')
    try:
        line = run(args)
    except SystemExit as e:
        line = f'nothing saved: {e}'
    except Exception as e:          # network down, GGG busy, disk full...
        line = f'failed: {type(e).__name__}: {e}'
    path = args.log if os.path.isabs(args.log) else os.path.join(ROOT, args.log)
    old = []
    if os.path.exists(path):
        with open(path, encoding='utf-8') as f:
            old = f.read().splitlines()[-199:]
    with open(path, 'w', encoding='utf-8') as f:
        f.write('\n'.join(old + [f'{stamp}  {line}']) + '\n')


def run(args):
    hours_wanted = max(1, min(12, args.hours))
    history_wanted = max(0, min(336, args.history_hours))

    with open(os.path.join(ROOT, 'data', 'currencies.json'), encoding='utf-8') as f:
        ids = {c['id'] for c in json.load(f)['currencies']}

    now = time.time()
    latest = latest_safe_hour(now)
    span = max(hours_wanted + 3, history_wanted)
    recent = []                 # (hour, data), newest first: the hours used for planning
    history = {}                # league -> 'a|b' -> [[hour index, volA, volB], ...]
    hist_hours = []
    for k in range(span):
        h = latest - k * HOUR
        data = get_hour(h)
        if k and k % 24 == 0:
            print(f'  ... {k} of {span} hours checked')
        if data is None:
            continue
        if len(recent) < hours_wanted:
            recent.append((h, data))
        if k < history_wanted:
            i = len(hist_hours)
            hist_hours.append(h)
            for m in data['markets']:
                a, b = m['market_pair']
                if a not in ids or b not in ids or not public(m['league']):
                    continue
                va, vb = m['volume_traded'][a], m['volume_traded'][b]
                if va > 0 and vb > 0:
                    history.setdefault(m['league'], {}).setdefault(a + '|' + b, []).append([i, va, vb])
        if len(recent) >= hours_wanted and k + 1 >= history_wanted:
            break
    if not recent:
        sys.exit('No published hours found. Try again in a few minutes.')
    prune_cache(now)

    # Keep currency-to-currency pairs, per league, per hour (newest first).
    leagues = {}
    for i, (hour, data) in enumerate(recent):
        for m in data['markets']:
            a, b = m['market_pair']
            if a not in ids or b not in ids or not public(m['league']):
                continue
            pair = leagues.setdefault(m['league'], {}).setdefault(a + '|' + b, [])
            pair.append([i,
                         m['volume_traded'][a], m['volume_traded'][b],
                         m['lowest_ratio'][a], m['lowest_ratio'][b],
                         m['highest_ratio'][a], m['highest_ratio'][b],
                         m['lowest_stock'][a], m['lowest_stock'][b],
                         m['highest_stock'][a], m['highest_stock'][b]])
    fetched = dt.datetime.fromtimestamp(now, dt.timezone.utc).isoformat(timespec='seconds')
    source = 'GGG public Currency Exchange history (hourly), web.poecdn.com/api/currency-exchange/poe2'
    write_js(args.out, 'POE2_PRICES', {
        'source': source,
        'fetchedAt': fetched,
        'hours': [hour for hour, _ in recent],
        'columns': ['hour', 'volA', 'volB', 'lowRatioA', 'lowRatioB', 'highRatioA', 'highRatioB',
                    'lowStockA', 'lowStockB', 'highStockA', 'highStockB'],
        'leagues': {lg: [[k.split('|')[0], k.split('|')[1], rows] for k, rows in pairs.items()]
                    for lg, pairs in sorted(leagues.items(), key=lambda kv: -len(kv[1]))},
    }, 'Safe to delete; run the script again to refresh.')
    if history_wanted:
        write_js(args.history_out, 'POE2_HISTORY', {
            'source': source,
            'fetchedAt': fetched,
            'hours': hist_hours,
            'columns': ['hour', 'volA', 'volB'],
            'leagues': {lg: [[k.split('|')[0], k.split('|')[1], rows] for k, rows in pairs.items()]
                        for lg, pairs in sorted(history.items(), key=lambda kv: -len(kv[1]))},
        }, 'Hour-by-hour traded amounts for the price outlook. Safe to delete.')
    # Written last, once both files are in place: a hosted page checks this small file for news instead of
    # downloading prices.js again every few minutes.
    stamp = os.path.join(os.path.dirname(os.path.abspath(args.out)), 'stamp.js')
    with open(stamp + '.tmp', 'w', encoding='utf-8') as f:
        f.write('window.POE2_STAMP = ' + json.dumps(fetched) + ';' + chr(10))
    os.replace(stamp + '.tmp', stamp)
    newest = dt.datetime.fromtimestamp(recent[0][0], dt.timezone.utc)
    msg = (f'Prices saved: {len(recent)} hour(s), newest {newest:%Y-%m-%d %H:%M} UTC, '
           f'{sum(len(p) for p in leagues.values())} pairs across {len(leagues)} leagues')
    print(msg + f' -> {args.out}')
    if history_wanted:
        print(f'History saved: {len(hist_hours)} hour(s) -> {args.history_out}')
    return msg


if __name__ == '__main__':
    main()
