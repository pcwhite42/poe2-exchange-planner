#!/usr/bin/env python3
"""Put the shared website together in _site/: the planner page as index.html, plus prices.js, history.js and
stamp.js next to it, and a robots.txt that asks search engines to leave it out.

Run build.py and tools/fetch_prices.py first. The GitHub workflow (.github/workflows/site.yml) runs all three
every hour and publishes _site/ on GitHub Pages.
"""
import os
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, '_site')
FILES = [('poe2-exchange-planner.html', 'index.html'), ('prices.js', 'prices.js'),
         ('history.js', 'history.js'), ('stamp.js', 'stamp.js')]


def main():
    missing = [src for src, _ in FILES if not os.path.exists(os.path.join(ROOT, src))]
    if missing:
        sys.exit('Missing: ' + ', '.join(missing) + '. Run build.py and tools/fetch_prices.py first.')
    os.makedirs(OUT, exist_ok=True)
    for src, dst in FILES:
        shutil.copyfile(os.path.join(ROOT, src), os.path.join(OUT, dst))
    with open(os.path.join(OUT, 'robots.txt'), 'w', encoding='utf-8') as f:
        f.write('User-agent: *\nDisallow: /\n')
    print('Site ready in ' + OUT)


if __name__ == '__main__':
    main()
