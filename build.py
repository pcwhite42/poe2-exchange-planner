#!/usr/bin/env python3
"""Build poe2-exchange-planner.html: one file with the data, icons, styles and scripts inside.

    python -I build.py

Only prices.js and history.js stay separate: tools/fetch_prices.py rewrites them whenever you refresh
prices, and the page loads them with plain <script src> tags (that works for a page opened from disk).
"""
import base64
import json
import os

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, 'poe2-exchange-planner.html')


def read(*parts):
    with open(os.path.join(ROOT, *parts), encoding='utf-8') as f:
        return f.read()


def script(text):
    # Keep "</script" inside the code from closing the tag early.
    return text.replace('</script', '<\\/script')


def main():
    data = json.loads(read('data', 'currencies.json'))
    icons = {}
    for c in data['currencies']:
        name = c['icon']
        if name and name not in icons:
            with open(os.path.join(ROOT, 'data', 'icons', name), 'rb') as f:
                icons[name] = 'data:image/webp;base64,' + base64.b64encode(f.read()).decode('ascii')
    digits = json.loads(read('data', 'digit-shapes.json'))['digits']
    payload = {'currencies': data['currencies'], 'layouts': data.get('layouts', []), 'icons': icons, 'digits': digits}
    html = TEMPLATE.format(
        css=read('src', 'app.css'),
        data=script(json.dumps(payload, separators=(',', ':'), ensure_ascii=False)),
        market=script(read('src', 'market.js')),
        planner=script(read('src', 'planner.js')),
        forecast=script(read('src', 'forecast.js')),
        salvage=script(read('src', 'salvage.js')),
        reader=script(read('src', 'tabreader.js')),
        app=script(read('src', 'app.js')),
    )
    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        f.write(html)
    print(f'Built {OUT} ({os.path.getsize(OUT) // 1024} KB, {len(data["currencies"])} currencies)')


TEMPLATE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>POE2 Exchange Planner</title>
<meta name="description" content="Find the cheapest way through the Path of Exile 2 Currency Exchange to pay for an item: least gold, least currency lost, or a middle ground. Plus where prices are heading.">
<style>
{css}
</style>
</head>
<body>
<header class="bar"><div class="bar-in">
  <span class="brand">POE2 <b>Exchange</b> Planner</span>
  <div class="bar-status">
    <label>League <select id="league" aria-label="League"></select></label>
    <span id="priceChip" class="chip none">No prices loaded</span>
    <a id="refreshBtn" class="btn-s" href="poe2planner-refresh:go" title="Runs the price download in a small window. The page loads the new prices by itself.">Refresh prices</a>
    <a id="folderBtn" class="btn-s" href="poe2planner-folder:open" title="Opens this tool's folder in File Explorer">Open folder</a>
  </div>
</div></header>

<main class="wrap">
  <p class="intro">Tell it what the item costs and what’s in your currency tab. It finds the cheapest way through the Currency Exchange to pay: the route that spends the least gold, the route that loses the least currency value, and a middle ground. Routes can chain several trades and turn gold into currency through vendor Scrolls of Wisdom. Further down: where prices are heading, and tips for your currency.</p>
  <p id="refreshNote" class="refresh-note" aria-live="polite" hidden></p>
  <div id="banner" class="banner" hidden></div>

  <div class="layout">
    <div class="inputs">
      <section class="card" aria-labelledby="askH">
        <h2 id="askH"><span class="step">1</span>What does the item cost?</h2>
        <div class="ask-row">
          <input id="price" type="text" inputmode="numeric" autocomplete="off" placeholder="0" aria-label="Price">
          <span id="targetIco"></span>
          <select id="target" aria-label="Currency the item is priced in"></select>
        </div>
        <div class="extras">
          <label>Gold fee shown on the listing <input id="itemGold" type="text" inputmode="numeric" autocomplete="off" placeholder="optional"></label>
          <label>Gold you have <input id="goldHeld" type="text" inputmode="numeric" autocomplete="off" placeholder="optional"></label>
        </div>
        <p class="hint">Buying from a Merchant’s Tab costs its own gold fee, shown on the listing. It’s the same on every route, so it only changes the totals.</p>
      </section>

      <section class="card" id="tabCard" aria-labelledby="tabH">
        <div class="tab-head">
          <h2 id="tabH"><span class="step">2</span>What’s in your stash tabs?</h2>
          <span id="tabTotal" class="tab-total"></span>
        </div>
        <div class="shot">
          <p class="shot-how"><b>Fill it from screenshots:</b> open a tab in game, press <kbd>PrtScn</kbd> (or <kbd>Win</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> around the stash), then come back here and press <kbd>Ctrl</kbd>+<kbd>V</kbd>. Or <button id="shotOpen" class="link" type="button">open screenshot files</button>, or drop several here at once. It works out which tab each one shows and fills only that tab, so you only redo the tabs that changed.</p>
          <input id="shotFile" type="file" accept="image/*" multiple hidden>
          <p id="shotStatus" class="hint" aria-live="polite"></p>
          <details id="shotPreviewBox" class="shot-prev" hidden><summary>See what it read</summary><canvas id="shotPreview"></canvas></details>
        </div>
        <div id="tabPick" class="tab-pick" role="group" aria-label="Which tab to show"></div>
        <div id="tabPages" class="tab-pick tab-pages" role="group" aria-label="Runes tab pages" hidden></div>
        <p id="tabRead" class="hint tab-read"></p>
        <div id="tab" class="tab" role="group" aria-label="Currency tab"></div>
        <div id="otherCur" class="other-list"></div>
        <div class="tab-foot">
          <span>Type each amount as the game shows it. Click the lock on a slot to keep it: it will never be traded away.</span>
          <span class="spacer"></span>
          <button id="clearTab" type="button">Clear this tab</button>
        </div>
      </section>

      <section class="card" aria-labelledby="howH">
        <h2 id="howH"><span class="step">3</span>How should it trade?</h2>
        <div class="opt-grid">
          <label>Most steps in one chain
            <select id="maxSteps"><option value="1">1</option><option value="2">2</option><option value="3">3</option><option value="4">4</option><option value="5">5</option></select>
          </label>
          <p class="hint">A step is one exchange trade or one vendor purchase. Gold → Scroll of Wisdom → Exalted → Divine is 3 steps. More steps can find cheaper routes but take longer to carry out.</p>
        </div>
        <fieldset class="speed">
          <legend>Speed</legend>
          <label><input type="radio" name="speed" id="speedNow"> <b>Trade now</b> <span class="hint">Uses the ratios people traded at recently, minus a small trading cost. Orders fill right away.</span></label>
          <label><input type="radio" name="speed" id="speedWait"> <b>Wait for a better ratio</b> <span class="hint">Places each order at the fair ratio and waits for someone to fill it. Gets more value, allows quieter markets and bigger orders, but can take hours. The gold fee is paid up front and isn’t refunded if you cancel.</span></label>
        </fieldset>
        <label class="check"><input type="checkbox" id="useVendor"> Let routes spend my gold at vendors</label>
        <p class="hint" id="vendorHint"></p>
      </section>
    </div>

    <div class="results">
      <section id="results" aria-live="polite"></section>
      <details id="moreChoices" class="more" hidden>
        <summary>Every route worth considering</summary>
        <p class="hint">Each row beats the rows below it on gold and the rows above it on value. Any other route is worse on both.</p>
        <div id="frontier"></div>
      </details>
      <details class="more">
        <summary>Settings and your own ratios</summary>
        <div class="settings-grid">
          <label>Trading cost per trade, in percent
            <input id="cost" type="number" min="0" max="20" step="0.5">
            <span class="hint">The price history gives the average ratio people traded at, not the gap between buyers and sellers. This allows for that gap on every trade. Default 1.</span>
          </label>
          <label>Skip quiet markets: least value traded per hour, in Exalted
            <input id="minPerHour" type="number" min="0" step="10">
            <span class="hint">Pairs that traded less than this are never used, because an order there may not fill. Default 50.</span>
          </label>
          <label>Largest order, in hours of that market’s usual trading
            <input id="capHours" type="number" min="0.25" max="24" step="0.25">
            <span class="hint">Routes never ask one market for more than this. Waiting for a better ratio allows 6 times as much. Default 1.</span>
          </label>
          <div><span class="tag">Gather small stacks into</span>
            <div id="hubList" class="hubs"></div>
            <p class="hint">Routes may pool several currencies into one of these before the last trade, for example many small stacks → Chaos → Divine. Chains through any other traded currency are found anyway.</p>
          </div>
        </div>
        <h3 class="tag" style="margin-top:1rem">What vendors sell for gold</h3>
        <p class="hint">Routes can buy these with your gold and trade them on. Scroll of Wisdom costs 25 gold at any vendor (the game files agree).</p>
        <ul id="vdList" class="ovr-list"></ul>
        <div class="ovr"><select id="vdItem" aria-label="Currency"></select> costs <input id="vdPrice" type="number" min="1" step="1" aria-label="Gold each"> gold each <button id="vdAdd" type="button">Add</button></div>
        <h3 class="tag" style="margin-top:1rem">Your own ratios</h3>
        <p class="hint">If the exchange window shows a different market ratio than the history, enter what the game shows. It replaces the history for that direction.</p>
        <div class="ovr">1 <select id="ovWant" aria-label="I want"></select> = <input id="ovRatio" type="number" min="0" step="any" aria-label="How many you pay"> <select id="ovHave" aria-label="I have"></select> <button id="ovAdd" type="button">Use this ratio</button></div>
        <ul id="ovList" class="ovr-list"></ul>
      </details>
    </div>
  </div>

  <section id="outlook" class="outlook card" aria-labelledby="olH" hidden>
    <div class="ol-head">
      <h2 id="olH">Price outlook and tips</h2>
      <label class="keep">Gold to keep for fees and respecs <input id="goldKeep" type="text" inputmode="numeric" autocomplete="off" placeholder="0"></label>
    </div>
    <div id="olBody"></div>
  </section>

  <section id="salvage" class="card salvage" aria-labelledby="svH">
    <h2 id="svH">Is it worth buying items to salvage?</h2>
    <div class="ic" id="itemCheck">
      <h3 class="ol-h">Check one item</h3>
      <div class="ic-grid">
        <fieldset class="seg"><legend>Item</legend>
          <label><input type="radio" name="icType" value="armour"><span>Armour</span></label>
          <label><input type="radio" name="icType" value="weapon"><span>Martial weapon</span></label>
          <label><input type="radio" name="icType" value="caster"><span>Wand, staff or sceptre</span></label>
        </fieldset>
        <fieldset class="seg"><legend>Quality</legend>
          <label><input type="radio" name="icQ" value="0"><span>Under 5%</span></label>
          <label><input type="radio" name="icQ" value="1"><span>5%+</span></label>
          <label><input type="radio" name="icQ" value="2"><span>10%+</span></label>
          <label><input type="radio" name="icQ" value="3"><span>15%+</span></label>
          <label><input type="radio" name="icQ" value="4"><span>20%+</span></label>
        </fieldset>
        <fieldset class="seg"><legend>Sockets</legend>
          <label><input type="radio" name="icS" value="0"><span>0</span></label>
          <label><input type="radio" name="icS" value="1"><span>1</span></label>
          <label><input type="radio" name="icS" value="2"><span>2</span></label>
          <label><input type="radio" name="icS" value="3"><span>3</span></label>
        </fieldset>
      </div>
      <div class="ic-grid ic-nums">
        <label>Price per item <span class="sv-row"><input id="icPrice" type="number" step="any" min="0" placeholder="optional" aria-label="Price per item"><select id="icPriceId" aria-label="Currency of the price"></select></span></label>
        <label>Gold fee per item <input id="icGold" type="text" inputmode="numeric" autocomplete="off" placeholder="0"></label>
        <label>How many <input id="icItems" type="number" min="1" step="1"></label>
      </div>
      <div id="icOut" aria-live="polite"></div>
      <div id="icTrade"></div>
    </div>
    <h3 class="ol-h">The most to pay for items from other players</h3>
    <p class="hint">Each row is what one item gives when you destroy it, and the most it can cost so you come out ahead of putting the same gold into Scrolls of Wisdom.</p>
    <div class="sv-qopts">
      <label>Quality on the item <span class="sv-row"><input id="svQ" type="number" min="0" max="30" step="1" aria-label="Quality percent"> %</span></label>
      <label>Sockets <span class="sv-row"><input id="svS" type="number" min="0" max="6" step="1" aria-label="Sockets on the item"></span></label>
      <label>Show prices in <select id="svQuote"></select></label>
    </div>
    <div id="svQuick" aria-live="polite"></div>
    <h3 class="ol-h">Work out one item in detail</h3>
    <p class="hint">For example, an item with 2 sockets salvages into 2 Artificer’s Shards, which is 0.2 of an Artificer’s Orb (10 shards make an orb). Enter what one item gives and what it costs.</p>
    <div class="sv-grid">
      <label>Each item salvages into <span class="sv-row"><input id="svAmount" type="number" step="any" min="0" aria-label="Amount per item"><select id="svGives" aria-label="Currency it salvages into"></select></span></label>
      <label>And also <span class="sv-row"><input id="svAmount2" type="number" step="any" min="0" placeholder="0" aria-label="Second amount per item"><select id="svGives2" aria-label="Second currency it salvages into"></select></span><span class="hint">For an item with quality and sockets: 4 Armourer’s Scrap and 0.2 Artificer’s Orb, say.</span></label>
      <label>Gold cost per item <input id="svGold" type="text" inputmode="numeric" autocomplete="off" placeholder="0"><span class="hint">A vendor’s price, or the gold fee on a listing.</span></label>
      <label>How many items <input id="svItems" type="number" min="1" step="1"><span class="hint">What you salvage is sold in whole orbs, so the batch size matters a little.</span></label>
      <label>Then <select id="svSell"></select></label>
      <label>Asking price per item <span class="sv-row"><input id="svPrice" type="number" step="any" min="0" placeholder="optional" aria-label="Asking price per item"><select id="svPriceId" aria-label="Currency of the asking price"></select></span><span class="hint">Leave empty to just see the most worth paying.</span></label>
      <label>Count gold at <span class="sv-row"><input id="svGoldPerEx" type="text" inputmode="numeric" autocomplete="off" aria-label="Gold per Exalted"> gold per Exalted</span><span class="hint" id="svGoldHint"></span></label>
    </div>
    <div id="svOut" aria-live="polite"></div>
  </section>

  <section class="how">
    <h2>How it works</h2>
    <ul>
      <li><b>Gold:</b> every exchange order costs a fixed amount of gold for each unit you ask for ("I Want"), paid when you place it. For example, 800 per Divine Orb, 160 per Chaos Orb and 120 per Exalted Orb. These amounts come from the game files.</li>
      <li><b>Prices:</b> the average ratios people actually traded at over the last few hours, from the game’s own public hourly exchange history. The newest hour counts most. Each currency’s value in Exalted is the single set of prices that best fits all those trades, with busier pairs counting more.</li>
      <li><b>Value lost</b> is what you give minus what you get, at those values. Change you keep, such as Exalted left over from selling a Divine, isn’t lost.</li>
      <li><b>No fake bargains:</b> a quiet pair sometimes trades at an odd ratio for an hour. The planner never counts a trade as better than the fitted value, because those deals are usually gone by the time you place an order. So a route can only save value by avoiding pairs that trade worse than it.</li>
      <li><b>Whole orbs only:</b> trades use whole units on both sides. Selling one Divine to cover a 50 Exalted price means asking for about 140 Exalted, and paying gold for all of them.</li>
      <li><b>Chains and gold:</b> a route may chain up to your step limit through any currency that trades. Vendor purchases count as a step: they spend gold and add the currency’s value, so a route that leans on gold can keep more of your currency. No order asks one market for more than it usually trades in an hour (6 hours when waiting for a better ratio).</li>
      <li><b>Waiting for a better ratio</b> prices every trade at the fitted fair value with no trading cost, and estimates how long each order takes to fill from how much that pair usually trades per hour.</li>
      <li><b>Forecasts</b> start from the latest price, follow the recent % trend, and let it fade (Holt’s method). How closely they follow and how fast trends fade are the settings that would have predicted this league’s busiest currencies best over its past days. Each currency’s range is sized from its own past misses, so jumpy currencies get wide ranges. Tips weigh the expected move against the cost of the trades, with gold counted at what vendor gold buys.</li>
      <li><b>Salvaging:</b> what one item gives is valued at market, minus the cost of selling it (whole orbs, the exchange’s ratio and gold fee) if you choose to sell. Gold, the item’s and the fees, is counted at what the same gold would buy through vendor Scrolls of Wisdom, so a gold price is only worth paying if it beats that. The table of items to buy rounds the most to pay to whole units of a familiar currency; what each item gives is from the community wiki (written before 1.0), so check one item first.</li>
      <li><b>How fresh prices are:</b> the game’s public exchange history gets one new file an hour, a little after the hour ends. Checking more often gets nothing newer. “Turn on auto refresh” downloads each new hour by itself; an open page picks it up within a minute.</li>
      <li><b>Middle ground</b> is the route closest to "best on both", after scaling gold and value lost to the same 0-to-1 range across the routes worth considering.</li>
      <li><b>Screenshots</b> are read on this page only: it fits each tab’s slot layout from the game files to the picture and keeps the tab whose slot frames all line up (if fewer than 9 in 10 do, it changes nothing). Then it matches each number’s digits against digit shapes it has seen before. Each screenshot fills only the tab it shows. The picture isn’t saved. Numbers you correct teach it new digit shapes, kept in this browser.</li>
      <li>Ratios move. Before placing an order, check the market ratio in the exchange window. If it differs a lot, enter it under "Your own ratios".</li>
    </ul>
  </section>
</main>

<script>window.PLANNER_DATA = {data};</script>
<script src="prices.js"></script>
<script src="history.js"></script>
<script>
{market}
</script>
<script>
{planner}
</script>
<script>
{forecast}
</script>
<script>
{salvage}
</script>
<script>
{reader}
</script>
<script>
{app}
</script>
</body>
</html>
"""

if __name__ == '__main__':
    main()
