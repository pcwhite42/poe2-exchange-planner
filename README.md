# POE2 Exchange Planner

Finds the cheapest way through the Path of Exile 2 Currency Exchange to pay for an item. You enter the
price and what's in your stash tabs (currency, Abyss, Breach, Essence, Liquids, Omens and Runes). It shows three routes:

- **Least gold:** the route that spends the least gold on exchange fees.
- **Least currency lost:** the route that gives up the least value to the market.
- **Middle ground:** a route that saves on both.

Routes can chain several trades (you set the most steps in one chain) through any currency that trades,
and can spend your gold at vendors: buy Scrolls of Wisdom for 25 gold each, sell them for Exalted or
Chaos, trade those for a Divine. Below the routes, a **price outlook** forecasts the busiest currencies
for the next 24 hours and 3 days, and gives tips for your currency and gold.

## Use it

1. Click **Refresh prices** at the top of the page (or double-click **`Refresh prices.cmd`**). It downloads
   the last 3 hours of exchange trades (`prices.js`) and a week of hourly history for the outlook
   (`history.js`). The first run takes a few minutes; later runs only fetch the new hours. An open page
   loads the new prices by itself: within seconds after clicking the button, within a minute otherwise.
   **Open folder** next to it opens this tool's folder.
2. Open **`poe2-exchange-planner.html`** in Edge or Chrome.
3. Enter the item's price.
4. Fill in your stash tabs. Either type the amounts, or open a tab in game, press **PrtScn** (or
   **Win+Shift+S** around the stash), come back and press **Ctrl+V**. You can also open or drop several
   screenshot files at once. It works out which tab each picture shows (currency, Abyss, Breach's
   Catalysts page, Essence, Liquids, Omens, or any page of the Runes tab) and fills in that tab only, so
   you only redo the tabs that changed. Each tab button shows how many kinds you hold and when it was
   last read. Slots it wasn't sure about get an orange outline: fix any wrong number and it learns that
   digit. The page remembers your amounts in your browser.
5. Click the lock on any slot you never want traded away.
6. Under **How should it trade?** pick the most steps in one chain (default 3), whether to trade now or
   wait for a better ratio, and whether routes may spend your gold at vendors (enter your gold in step 1).

Before you place an order, check the market ratio in the exchange window. If it's quite different from
what the planner expected, enter it under "Settings and your own ratios".

## The page's Refresh prices and Open folder buttons

A page opened from disk isn't allowed to run programs or open folders. So the two buttons are links of
two private kinds (`poe2planner-refresh:` and `poe2planner-folder:`), and **`Set up page buttons.cmd`**
tells Windows what to do with them, for your Windows user only. One runs `tools/refresh-from-page.cmd`;
the other opens this folder in File Explorer. The commands take nothing from the link, so a link (even
one on another website) can only ever do those two things, and the browser asks before opening one.
Run the setup again if you move this folder. **`Remove page buttons.cmd`** undoes it.

## Is it worth buying items to salvage?

The last section of the page starts with **Check one item**: tap the item type (armour, martial weapon, or
wand, staff or sceptre), its quality (under 5%, 5%+, 10%+, 15%+, 20%+) and its sockets (0 to 3), type its
price and gold fee (and how many), and it says "Worth it" or "Not worth it", by how much, and the most worth
paying with that gold fee.

**Total cost against total gain.** Once a price or gold fee is in, a two-sided summary shows, for all the
items together: **You pay** (the price, the gold fee, the exchange fees to sell what you salvage) and **You get
back** (each currency the sales bring, and anything kept), each with its total in Exalted and a bar to compare
them, then the profit or loss (also in Chaos and Divine) and how many times what you pay you get back. Gold
counts at what it buys through Scrolls of Wisdom. The detailed calculator shows the same summary.

**Find these on the trade site.** Under the card, a button (three for martial weapons: one-handed, two-handed,
bows and crossbows) opens the official PoE2 trade site with the search already filled in: that item type, the
quality and sockets you picked, instant buyout only, priced up to the most worth paying (in "Exalted Orb
equivalent"), gold fee up to the one you entered (2,000 if none), cheapest first. It uses the trade site's own
`?q=` link parameter, the same way the Exiled Exchange 2 tool builds links. This page never contacts the trade
site: your browser runs the search under your own login, and you buy each item yourself. Press **Live Search**
on the trade site to see new listings as they appear. The filter names come from GGG's filter list as copied
into the Sidekick tool for 1.0; if the trade site changes them, a search may come up wider than expected.

**Selling what you salvage.** By default each output (the scraps, the Artificer's Orbs) is sold for whichever
pays most of Divine, Chaos or Exalted. A table per output compares the three: the ratio, what each unit brings
after the gold fee, and the gold fee per unit. The best one takes as much as it can in whole trades. What's
left (say, too few scraps for one more Divine) goes to the next best if it pays at least 90% as well;
otherwise it's kept and counted at market value. Each row has a box for **the ratio you see in the game**
(like 1 Chaos Orb for 2.6 Armourer's Scrap). It's saved with your own ratios in Settings, so the route
planner uses it too. Clear the box to go back to the market's ratio. You can also pick "sell it all for"
one currency, or keep everything, under the detailed calculator.

Below that is a table: the most to pay for items from other players. Each row is
one kind of item and what it gives when you destroy it:

- Salvage Bench, sockets: 1 Artificer's Shard per socket (rows for 1 and 2 sockets);
- Salvage Bench, quality: 1 Armourer's Scrap, Blacksmith's Whetstone or Arcanist's Etcher per 5% quality
  (set the quality above the table; between steps of 5% you sometimes get 1 extra, which isn't counted);
- Salvage Bench, quality and sockets together: armour or a martial weapon gives both its quality currency and
  its Artificer's Shards (set the sockets above the table too);
- disenchanting at a vendor: 1 Transmutation, Regal or Chance Shard for a magic, rare or unique item.

For each it says, for example: worth it if it costs about 2 Orbs of Augmentation, plus a gold fee under
133; or under 810 gold if you pay only gold. That is what it takes to come out ahead of putting the same
gold into Scrolls of Wisdom. The price is in the most familiar currency that fits as whole units, or one you
pick. When the rounded price leaves almost no room for a gold fee, it also gives the price one unit lower.
"Work it out below" copies the row into the detailed calculator.

Shards making an orb at 10 is from the game files. What each item gives is from the community wiki, written
before 1.0, so salvage or disenchant one item and check before buying many.

Below the table, the detailed calculator answers this for anything that salvages into currency (up to two
things per item, like 4 Armourer's Scrap and 0.2 Artificer's Orb). For example, an item
with 2 sockets salvages into 2 Artificer's Shards, which is 0.2 of an Artificer's Orb (10 shards make an
orb). Enter what one item gives, its gold cost (a vendor's price, or a listing's gold fee), how many you'd
buy, and whether you'd keep or sell what you get. It shows:

- what one item is worth to you, in Exalted, after the gold and the cost of selling (whole orbs, the
  exchange's ratio and its gold fee);
- the most worth paying per item in Exalted, Chaos, Divine, Alchemy, Regal, Transmutation and so on
  ("at least 5 items for 1 Exalted" when it's under one per item);
- the most worth paying in gold alone, compared with what the same gold makes through vendor Scrolls of
  Wisdom. Gold is counted at that rate unless you enter your own;
- with an asking price filled in: worth it or not, and the profit per item and for the batch.

It doesn't count your time spent salvaging and selling.

## Sharing it with friends

**The live site: https://pcwhite42.github.io/poe2-exchange-planner/** (prices refresh every hour on GitHub).

Two ways, both free:

- **A website (recommended).** The repository includes `.github/workflows/site.yml`. On GitHub, it runs every
  hour at 27 minutes past: it downloads the new hours of GGG's public exchange history, rebuilds the page and
  publishes it on GitHub Pages. Friends just open the address, on a PC or a phone; nothing runs on anyone's PC.
  On the website the two PC-only buttons are hidden, and the page checks a tiny `stamp.js` every 5 minutes and
  only downloads new prices when they changed. Everything a friend enters stays in their own browser. The page
  asks search engines not to list it (`noindex`, `robots.txt`), but anyone with the address can open it.
  Free GitHub accounts need the repository to be public. `.gitignore` keeps out the downloaded hours, the built
  files and the screenshot crops in `tests/fixtures`. GitHub turns off hourly jobs in a repository with no new
  commits for 60 days (it emails first); push any change, or press "Enable workflow" on the Actions tab.
- **A zip to run on their own PC.** `python -I tools/make_share_zip.py` writes `share/POE2-Exchange-Planner.zip`:
  the page with the current prices, the .cmd files, the three Python scripts they run, and `READ ME FIRST.txt`.
  Fresh prices need Python 3 on their PC.

`python -I tools/make_site.py` builds the website folder (`_site/`) locally, the same way the workflow does.

## How fresh the prices are

GGG publishes one new file of exchange history per hour, a little after the hour ends, and never changes
it afterwards. There's no published request limit, but asking more often than hourly gets nothing new,
and asking for an hour before it's out gets a "not found" answer that GGG's network keeps for a year.
Live prices (the exchange's current offers) are only visible in the game.

**`Turn on auto refresh.cmd`** sets up a Windows scheduled task for your user ("POE2 Exchange
Planner\Refresh prices") that downloads each new hour at 27 minutes past, using Python without a window,
so nothing pops up while you play. An open page picks the new prices up within a minute. Each run adds a
line to `tools/refresh.log`. **`Turn off auto refresh.cmd`** removes the task.

## Chains, gold and waiting

- **A step** is one exchange trade or one vendor purchase. Gold → Scroll of Wisdom → Exalted → Divine is
  3 steps. The planner searches every chain up to your limit through currencies that actually traded.
- **Gold at vendors:** buying from a vendor spends gold and adds the currency's value, so routes that lean
  on gold keep more of your currency. Scroll of Wisdom is set to 25 gold (the game's own price table,
  `GoldBaseTypePrices`, says 25). The shop tables don't clearly say what else vendors stock, so you can
  add other items under Settings. At December 14 prices gold buys currency at about 3,000 to 3,500 gold
  per Exalted this way.
- **Order size:** no order asks one market for more than it usually trades in an hour (setting: "Largest
  order"). The Scroll of Wisdom → Exalted market takes roughly 450 Exalted worth an hour, so very large
  gold conversions are spread over several hours.
- **Wait for a better ratio:** every trade is priced at the fitted fair value with no trading cost, quieter
  markets are allowed, orders can be 6 times larger, and each step shows roughly how long it takes to fill.
  The gold fee is paid when you place the order and isn't refunded if you cancel.

## Price outlook and tips

- **Forecast (Holt's method on the log of each value):** the price "now" moves most of the way to each
  new hour's price, so the forecast always starts from about the latest real price; the trend (a % change
  per hour) is nudged by each hour's change, and fades going forward. The three settings (how closely it
  follows, how fast the trend adapts, how fast it fades) are picked per league: the mix that would have
  predicted that league's busiest currencies best over its past days, each currency counting equally.
  Each currency's shaded range is sized from its own past misses, so it would have held the real price
  8 times out of 10. Jumpy currencies (Orb of Chance) get wide ranges, steady ones (Divine) narrow ones.
- **Track record:** each chart says how its 24-hour forecasts did on past hours of this league, against
  simply guessing "no change". Those replays overlap, so treat the hit counts as rough.
- **Tips** only suggest moving into Divine, Exalted or Chaos. A gold tip turns spare gold (above the
  amount you keep for fees and respecs) into the one expected to be worth most in 3 days. A swap tip
  appears when the expected gain beats the cost of the trades (value lost, plus gold counted at what
  vendor gold buys) with at least a 65% chance of coming out ahead.
- **Too jumpy to forecast:** markets that trade only a few times a day give forecasts like "+37,000% in 3
  days". A forecast is shown only if its 3-day range spans at most 6 times from low to high and it expects at
  most a 3-fold move either way (on 14 Dec 2026: 72 of 440 items, and 23 of the 30 busiest). The others say
  "Too jumpy to forecast", sort last, and are never used for tips or the charts.
- **Every forecast as a table:** click a column heading to sort (again to reverse); pick Exalted, Chaos or
  Divine for the values; type to find an item.
- Forecasts only carry recent trends forward. A patch or hotfix can turn a market within hours.

## Reading a screenshot

The picture stays on the page: it isn't saved or sent anywhere.

1. **Find the tab.** The game files give every slot's position in each stash tab (11 layouts: the
   currency, Abyss, Breach, Essence, Delirium and Ritual tabs, and the Runes tab's 5 pages). On screen,
   a slot sits at offset + scale x position. For a full-screen screenshot the scale is about the screen
   height divided by 1600 (1.35 on a 2160-pixel screen), and a search nudges scale and offset until every
   slot lines up as a dark square with a lighter edge. For a snip it scans the whole picture; only the
   slots need to be in it. It tries every layout quickly, fits the three best properly and keeps the
   winner, but only if at least 9 in 10 of its slot frames really are in the picture. The right tab
   shows all of them, a wrong one at most about 85%, so a page it doesn't know (like Breach's Wombgifts)
   changes nothing. About half a second to a second per screenshot (a few seconds the very first time,
   before it knows your screen size).
2. **Read the numbers.** The count is grey-white text in the slot's top-left corner. It's cut into
   digits, and each digit is matched against known shapes. `data/digit-shapes.json` holds shapes cut
   from a 3840x2160 screenshot. On that screen the game draws each digit identically every time, so
   matches are exact. It has every digit except 0, which is recognised by its shape (one round hole)
   until you've corrected a 0 once.
3. **Learn.** Fixing a flagged slot adds its digit shapes, kept in your browser. Edits to slots that
   weren't flagged teach nothing, since you might have spent some currency since the screenshot.

Public stash tabs can't replace screenshots: GGG's feed of public tabs is for registered apps only,
and the third-party API notes we read say it covers Path of Exile 1. Reading your own stash needs an
app login that GGG isn't currently issuing. The PoE Overlay II Sync browser extension doesn't hold tab
contents either: it only hands your website login cookie to the overlay app, and this tool won't use
that cookie.

The PoE Overlay II Sync browser extension doesn't help either. Its only job is to hand your
pathofexile2.com login cookie and account name to the PoE Overlay II app on your own computer. The app
then reads your stash with that login and keeps the login encrypted. Its own saved data holds settings
and which stash tabs to track, not a readable copy of your currency. Using that cookie here would mean
handling your login, so this tool doesn't.

## Where the numbers come from

- **Gold fees:** from the game files, table `CurrencyExchange`, column `GoldPurchaseFee`. That's a fixed
  amount per unit you ask for ("I Want"), paid when you place the order. Guides written for 1.0 agree:
  Conquest Capped's currency-flipping guide and RaidDex's Currency Exchange guide, both December 2026.
- **Vendor price:** Scroll of Wisdom 25 gold, from the game files (`GoldBaseTypePrices`).
- **Prices:** GGG's public hourly Currency Exchange history,
  `https://web.poecdn.com/api/currency-exchange/poe2/<hour>`. The newest hour is published shortly
  after it ends. The download script waits 25 minutes after an hour ends before asking for it, because
  asking too early returns "not found", and GGG's network keeps that answer for a year. Downloaded hours
  are kept in `tools/cache/` and deleted after 9 days.
- **Stash tab layouts and icons:** from the game files (`CurrencyStashTabLayout` and the Abyss, Breach, Essence,
  Delirium, Ritual and Socketable tab layouts; `ItemVisualIdentity`). Breach's position columns have no names in
  the schema; they were matched against a screenshot of the tab.

## Files

| File | What it is |
|---|---|
| `poe2-exchange-planner.html` | The page. Built by `build.py`; don't edit it by hand. |
| `Refresh prices.cmd` | Downloads prices. Same as the page's Refresh prices button. |
| `Set up page buttons.cmd`, `Remove page buttons.cmd` | Make the page's two buttons work, or undo that (`tools/page_buttons.py`). |
| `Turn on auto refresh.cmd`, `Turn off auto refresh.cmd` | Hourly automatic price download, on or off (`tools/auto_refresh.py`). |
| `prices.js` | Downloaded prices (last 3 hours, full detail), written by `tools/fetch_prices.py`. |
| `history.js` | Hour-by-hour traded amounts for the last week, for the outlook. Same script. |
| `stamp.js` | Just the time of the last refresh, so the website can check for new prices cheaply. Same script. |
| `.github/workflows/site.yml` | The hourly GitHub job that refreshes prices and publishes the website. |
| `tools/make_site.py`, `tools/make_share_zip.py` | Build the website folder `_site/`, or the zip for friends in `share/`. |
| `src/planner.js` | Finds the routes: chains up to the step limit, vendor gold, order caps, whole-unit trades, gold fees, value lost. |
| `src/forecast.js` | The price outlook, its track record, and the tips. |
| `src/salvage.js` | Whether buying items to salvage is worth it: break-even prices in currency and in gold, and the short per-item answers. |
| `src/market.js` | Turns trade history into per-currency values and per-pair rates. |
| `src/tabreader.js` | Finds the tab in a screenshot and reads the stack counts. |
| `src/app.js`, `src/app.css` | The page's behaviour and look. |
| `data/digit-shapes.json` | Digit shapes for reading counts, from a 3840x2160 screenshot. |
| `data/currencies.json`, `data/icons/` | The 464 exchange items in these tabs, their fees, icons and the 11 tab layouts, from the game files. |
| `tools/game-data/` | Scripts that read those tables from the game install (read-only). |
| `tests/` | `node --test tests/*.test.mjs` (55 tests; `fixtures/` holds crops of real currency, Abyss, Essence, Omens and Runes tabs; the 9 tests that read them are skipped when they're missing) |

## After a game patch

Re-read the game tables from a scratch folder (never inside the game install), then rebuild:

    node tools/game-data/dump.mjs <scratch> CurrencyExchange CurrencyExchangeCategories CurrencyItems BaseItemTypes ItemVisualIdentity CurrencyStashTabLayout AbyssStashTabLayout BreachStashTabLayout EssenceStashTabLayout DeliriumStashTabLayout RitualStashTabLayout SocketableStashTabLayout SocketableStashTabSubGroup
    python -I tools/game-data/make_currencies.py <scratch>/raw data/currencies.json <scratch>/icon-paths.json
    python -I build.py

New items need their icons: copy the art listed in `icon-paths.json` with `tools/game-data/get-files.mjs`
(into scratch), then save each as a 64x64 WebP in `data/icons/` under the name `currencies.json` gives it.

`dump.mjs` uses the reader library installed in the POE2 Leveling Ledger's `tools/game-data` folder, and
needs a `schema/schema.min.json` in the scratch folder.
