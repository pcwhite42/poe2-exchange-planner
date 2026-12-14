/* POE2 Exchange Planner: the page. Reads the inputs, builds the market, runs the planner, shows routes.
 *
 * Needs (all embedded by build.py except prices.js):
 *   window.PLANNER_DATA   currencies from the game files, plus icons as data: URLs
 *   window.POE2_PRICES    from prices.js next to the page (tools/fetch_prices.py), optional
 *   window.POE2_HISTORY   from history.js next to the page (same script), optional: the price outlook
 *   window.PoeExchangeMarket, window.PoeExchangePlanner, window.PoeExchangeForecast
 * Remembers your inputs in this browser (localStorage) so you don't retype them. Nothing leaves the page.
 */
(function () {
  'use strict';
  var DATA = window.PLANNER_DATA, MK = window.PoeExchangeMarket, PL = window.PoeExchangePlanner, FC = window.PoeExchangeForecast;
  var SV = window.PoeSalvage;
  var EX = 'Metadata/Items/Currency/CurrencyAddModToRare';
  var DIV = 'Metadata/Items/Currency/CurrencyModValues';
  var CHAOS = 'Metadata/Items/Currency/CurrencyRerollRare';
  var WISDOM = 'Metadata/Items/Currency/CurrencyIdentification';
  var ARTIFICER = 'Metadata/Items/Currency/CurrencyAddEquipmentSocket';
  var C_ = 'Metadata/Items/Currency/';
  // Currencies item prices are usually asked in, for the salvage break-even table.
  var PRICED_IN = [EX, CHAOS, DIV, C_ + 'CurrencyUpgradeToRare', C_ + 'CurrencyUpgradeMagicToRare', C_ + 'CurrencyUpgradeToMagic',
                   C_ + 'CurrencyAddModToMagic', C_ + 'CurrencyUpgradeRandomly', C_ + 'CurrencyCorrupt', C_ + 'CurrencyRemoveMod'];
  var GOLD = PL.GOLD;
  var MONEY = [DIV, EX, CHAOS];          // the currencies people save in: tips only suggest moving into these
  var PATIENT_HOURS = 6;                 // waiting for a fill: orders may be this many times larger
  var STORE = 'poe2-exchange-planner/v1';
  var QUIET = 200;                       // below this many Exalted worth traded per hour, call a market quiet

  var CUR = {}, ORDER = [];
  DATA.currencies.forEach(function (c) { CUR[c.id] = c; ORDER.push(c.id); });
  // Stash tab layouts from the game files: the currency tab, Abyss, Breach, Essence, Delirium, Ritual and
  // each page of the Runes tab. Positions are in the game's layout units.
  var LAYOUTS = DATA.layouts || [], LAYOUT = {};
  LAYOUTS.forEach(function (L) { LAYOUT[L.id] = L; });
  var TAB_ORDER = ['currency', 'abyss', 'breach', 'essence', 'delirium', 'ritual', 'runes'];
  var TAB_LABEL = { currency: 'Currency', abyss: 'Abyss', breach: 'Breach', essence: 'Essence', delirium: 'Liquids',
                    ritual: 'Omens', runes: 'Runes' };
  var RUNE_PAGES = ['runes', 'runes-kalguuran', 'soul-cores', 'idols', 'augments'];
  var PAGE_LABEL = { runes: 'Runes', 'runes-kalguuran': 'Kalguuran Runes', 'soul-cores': 'Soul Cores', idols: 'Idols',
                     augments: 'Ancient Augments' };
  function groupOf(layoutId) { return RUNE_PAGES.indexOf(layoutId) >= 0 ? 'runes' : layoutId || 'currency'; }
  function layoutName(id) { return groupOf(id) === 'runes' && id !== 'runes' ? 'Runes (' + PAGE_LABEL[id] + ')' : TAB_LABEL[id] || id; }
  /** The items shown on one layout (for the currency tab, also the few currencies it has no slot for). */
  function itemsOf(layoutId) {
    var L = LAYOUT[layoutId], ids = L ? L.slots.map(function (sl) { return sl.id; }) : [];
    if (layoutId === 'currency') ORDER.forEach(function (id) { if (!CUR[id].tab && CUR[id].home === 'currency') ids.push(id); });
    return ids.filter(function (id) { return CUR[id]; });
  }

  // Opened from a web address (a shared copy, updated every hour by the site itself) rather than from disk.
  // Then the two PC-only buttons are hidden and the text points at the site instead of Refresh prices.cmd.
  var HOSTED = /^https?:$/.test(location.protocol);
  var prices = window.POE2_PRICES || null;
  var state = Object.assign({
    league: '', target: DIV, price: '', itemGold: '', goldHeld: '',
    holdings: {}, locked: {}, cost: 1, minPerHour: 50,
    hubs: [EX, DIV, CHAOS], overrides: [],
    maxSteps: 3, patient: false, useVendor: true, vendor: {}, capHours: 1, goldKeep: '100000',
    salvage: {}, view: 'currency', runesPage: 'runes', tabReads: {},
    itemCheck: { type: 'armour', q: '4', sockets: '2', price: '', priceId: EX, gold: '', items: '1' },
    olSort: { key: 'name', dir: 1 }, olUnit: EX
  }, load());
  // Salvage calculator: 2 sockets = 2 Artificer's Shards = 0.2 Artificer's Orb (10 shards make an orb).
  state.salvage = Object.assign({ amount: '0.2', id: ARTIFICER, gold: '', items: '50', sellTo: 'best', goldPerEx: '',
                                  price: '', priceId: EX, quality: '20', sockets: '2', quote: '', amount2: '', id2: ARTIFICER }, state.salvage);
  // Older saves sold everything for Exalted, the old default: switch them once to whichever pays most.
  if (!state.salvage.sellV) { if (state.salvage.sellTo === EX) state.salvage.sellTo = 'best'; state.salvage.sellV = 2; }
  state.itemCheck = Object.assign({ type: 'armour', q: '4', sockets: '2', price: '', priceId: EX, gold: '', items: '1' }, state.itemCheck);
  // Scroll of Wisdom: 25 gold at any vendor (game files, BaseItemTypes price table; matches the game).
  if (!state.vendorSet) { state.vendor[WISDOM] = 25; state.vendorSet = true; }
  var marketCache = null;

  function $(id) { return document.getElementById(id); }
  function load() { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; } }
  var saveTimer = 0;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* private window */ } }, 300);
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var COIN = '<svg class="coin" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="var(--gold)"/><circle cx="12" cy="12" r="5.5" fill="none" stroke="rgba(0,0,0,.35)" stroke-width="1.6"/></svg>';
  function icon(id, cls) {
    if (id === GOLD) return COIN;
    var c = CUR[id], src = c && DATA.icons[c.icon];
    return src ? '<img class="' + (cls || '') + '" src="' + src + '" alt="">' : '';
  }
  function name(id) { return id === GOLD ? 'Gold' : CUR[id] ? CUR[id].name : id; }
  function int(s) { var n = parseInt(String(s).replace(/[^\d]/g, ''), 10); return isFinite(n) ? n : 0; }
  function fmtInt(n) { return Math.round(n).toLocaleString(); }
  function agoText(t) {
    var m = (Date.now() - t) / 60000;
    return m < 1 ? 'just now' : m < 90 ? Math.round(m) + ' minute' + (Math.round(m) === 1 ? '' : 's') + ' ago' :
           m < 48 * 60 ? Math.round(m / 60) + ' hours ago' : Math.round(m / 1440) + ' days ago';
  }
  /** <option>s for every item: `first` on top, then the currency tab's items, then each other tab as a group. */
  function itemOptions(first, sel) {
    var opt = function (id) { return '<option value="' + esc(id) + '"' + (id === sel ? ' selected' : '') + '>' + esc(name(id)) + '</option>'; };
    var html = (first || []).map(opt).join(''), groups = {};
    ORDER.forEach(function (id) {
      if (first && first.indexOf(id) >= 0) return;
      var g = groupOf(CUR[id].home);
      (groups[g] = groups[g] || []).push(id);
    });
    TAB_ORDER.forEach(function (g) {
      if (!groups[g]) return;
      var inner = groups[g].sort(function (a, b) { return name(a).localeCompare(name(b)); }).map(opt).join('');
      html += g === 'currency' ? inner : '<optgroup label="' + esc(TAB_LABEL[g] + ' tab') + '">' + inner + '</optgroup>';
    });
    return html;
  }
  function fmtNum(v) {
    var a = Math.abs(v);
    return a >= 100 ? fmtInt(v) : a >= 10 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toFixed(3);
  }

  /* ---------- prices ---------- */

  function leagueList() { return MK.leagues(prices); }
  function currentLeague() {
    var ls = leagueList();
    if (state.league && ls.indexOf(state.league) >= 0) return state.league;
    var main = ls.filter(function (l) { return !/^HC |Standard|Early Access/.test(l); })[0];
    return main || ls[0] || '';
  }
  /**
   * The market the planner uses. Trading now: recent ratios (never better than fair), less the trading
   * cost, busy pairs only, orders up to `capHours` of a pair's usual trading. Waiting for a fill
   * (patient): fair ratios with no cost, quieter pairs allowed, orders up to PATIENT_HOURS times larger.
   */
  function market() {
    var league = currentLeague(), cost = Math.max(0, Math.min(20, +state.cost || 0)) / 100;
    var patient = !!state.patient, capH = Math.max(0.25, +state.capHours || 1) * (patient ? PATIENT_HOURS : 1);
    var minPH = patient ? Math.min(+state.minPerHour || 0, 5) : (+state.minPerHour || 0);
    var key = [league, cost, minPH, capH, patient, JSON.stringify(state.overrides), JSON.stringify(state.vendor)].join('|');
    if (marketCache && marketCache.key === key) return marketCache;
    var base = MK.build(prices, league, { cost: patient ? 0 : cost, patient: patient });
    var pairs = {}, caps = {};
    Object.keys(base.pairs).forEach(function (k) {
      var info = base.info[k];
      if ((info.perHour || 0) < minPH) return;
      pairs[k] = base.pairs[k];
      if (info.perHourUnits > 0) caps[k] = Math.max(1, Math.floor(info.perHourUnits * capH));
    });
    // Your own ratios from the game window: "1 want = R have", so want per have = 1 / R. Used as is, no cap.
    state.overrides.forEach(function (o) {
      if (o.ratio > 0 && CUR[o.have] && CUR[o.want]) { pairs[o.have + '>' + o.want] = 1 / o.ratio; delete caps[o.have + '>' + o.want]; }
    });
    var fees = {};
    DATA.currencies.forEach(function (c) { fees[c.id] = c.fee; });
    marketCache = { key: key, base: base, capHours: capH, patient: patient,
      m: PL.makeMarket({ values: base.values, fees: fees, pairs: pairs, caps: caps, vendor: state.vendor,
                         derive: false, feeSide: 'receive' }) };
    return marketCache;
  }

  /** Read a prices.js file or a raw hour from GGG's feed (picked from disk) without running it. */
  function parsePriceFile(text) {
    var t = text.trim(), json;
    var at = t.indexOf('window.POE2_PRICES');
    if (at >= 0) {
      var start = t.indexOf('{', at), end = t.lastIndexOf('}');
      json = JSON.parse(t.slice(start, end + 1));
      if (!json.leagues) throw new Error('not a prices file');
      return json;
    }
    json = JSON.parse(t);
    if (json.leagues) return json;
    if (!Array.isArray(json.markets)) throw new Error('not a prices file');
    // One raw hour from web.poecdn.com/api/currency-exchange/poe2/<hour>
    var hour = (+json.next_change_id || 0) - 3600, leagues = {};
    json.markets.forEach(function (m) {
      var a = m.market_pair && m.market_pair[0], b = m.market_pair && m.market_pair[1];
      if (!CUR[a] || !CUR[b] || /\(PL/.test(m.league)) return;
      (leagues[m.league] = leagues[m.league] || []).push([a, b, [[0,
        m.volume_traded[a], m.volume_traded[b], m.lowest_ratio[a], m.lowest_ratio[b], m.highest_ratio[a], m.highest_ratio[b],
        m.lowest_stock[a], m.lowest_stock[b], m.highest_stock[a], m.highest_stock[b]]]]);
    });
    return { source: 'raw hour file', fetchedAt: new Date().toISOString(), hours: [hour > 0 ? hour : 0], leagues: leagues };
  }

  /* ---------- top bar and banner ---------- */

  function renderStatus() {
    var chip = $('priceChip'), sel = $('league'), banner = $('banner');
    var ls = leagueList();
    sel.innerHTML = ls.map(function (l) { return '<option' + (l === currentLeague() ? ' selected' : '') + '>' + esc(l) + '</option>'; }).join('');
    sel.parentNode.hidden = !ls.length;
    if (!prices) {
      chip.className = 'chip none';
      chip.textContent = 'No prices loaded';
      banner.hidden = false;
      banner.innerHTML = HOSTED ? '<h2>Prices didn’t load</h2><p>Reload the page in a minute. This site downloads the game’s public ' +
          'Currency Exchange history every hour by itself.</p>' :
        '<h2>Load prices first</h2>' +
        '<p>Click <b>Refresh prices</b> at the top right (or double-click <code>Refresh prices.cmd</code> in this tool’s folder). ' +
        'It downloads the last few hours of Currency Exchange trades from the game’s own public feed, and the page loads them by itself.</p>' +
        '<p>Or pick a prices file: <input type="file" id="priceFile" accept=".js,.json"></p>';
      if ($('priceFile')) $('priceFile').addEventListener('change', onPriceFile);
      return;
    }
    var mk = market().base, endMs = (mk.hourEnd || 0) * 1000, ageH = (Date.now() - endMs) / 3600000;
    var when = endMs ? new Date(endMs).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '?';
    var age = ageH < 1 ? 'under an hour ago' : Math.round(ageH) + (Math.round(ageH) === 1 ? ' hour ago' : ' hours ago');
    chip.className = 'chip ' + (ageH > 3 ? 'old' : 'ok');
    chip.textContent = 'Prices up to ' + when + ' (' + age + ')';
    chip.title = 'Average ratios actually traded in the last ' + mk.hours + ' hour(s), newest hour counting most. Source: ' + (prices.source || '');
    banner.hidden = !(ageH > 3);
    if (ageH > 3) banner.innerHTML = '<h2>These prices are ' + Math.round(ageH) + ' hours old</h2>' + (HOSTED ?
      '<p>This site normally updates them every hour, and this page picks new ones up by itself. If they stay old, its hourly update has stopped: ' +
      'tell whoever shared it with you.</p>' :
      '<p>Click <b>Refresh prices</b> at the top right (or double-click <code>Refresh prices.cmd</code> in this tool’s folder). The page loads the new prices by itself.</p>');
  }

  function onPriceFile(ev) {
    var f = ev.target.files && ev.target.files[0];
    if (!f) return;
    f.text().then(function (t) {
      prices = parsePriceFile(t);
      marketCache = null; outlookCache = null;
      renderAll();
    }).catch(function () { alert('That file isn’t a prices file from this tool or from the exchange feed.'); });
  }

  /* ---------- inputs ---------- */

  function renderAsk() {
    var sel = $('target');
    sel.innerHTML = itemOptions([EX, DIV, CHAOS], state.target);
    $('price').value = state.price;
    $('itemGold').value = state.itemGold;
    $('goldHeld').value = state.goldHeld;
    $('targetIco').innerHTML = icon(state.target, 'cur-ico');
    $('maxSteps').value = String(state.maxSteps);
    $('speedNow').checked = !state.patient;
    $('speedWait').checked = !!state.patient;
    $('useVendor').checked = !!state.useVendor;
    $('goldKeep').value = state.goldKeep;
    renderVendorHint();
  }

  function renderVendorHint() {
    var ids = Object.keys(state.vendor);
    var list = ids.map(function (id) { return name(id) + ' (' + fmtInt(state.vendor[id]) + ' gold each)'; }).join(', ');
    $('vendorHint').textContent = !ids.length ? 'No vendor items set. Add some under Settings.' :
      !int(state.goldHeld) && state.useVendor ? 'Enter the gold you have above, so routes know how much they can spend. Vendors sell: ' + list + '.' :
      'Vendors sell: ' + list + '. Change this under Settings.';
  }

  var LOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">' +
             '<rect x="5" y="11" width="14" height="10" rx="2" fill="rgba(0,0,0,.55)"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';

  function renderTab() {
    var L = LAYOUT[state.view] || LAYOUT.currency, W = L.size[0], H = L.size[1], html = '', others = '';
    if (L.id !== state.view) state.view = L.id;
    var input = function (id, n, cls) {
      return '<input type="text" inputmode="numeric" autocomplete="off"' + (cls ? ' class="' + cls + '"' : '') + ' data-id="' + esc(id) +
             '" value="' + esc(n) + '" placeholder="0" aria-label="' + esc(CUR[id].name) + ' you have">';
    };
    L.slots.forEach(function (sl) {
      var id = sl.id, c = CUR[id];
      if (!c) return;
      var n = state.holdings[id] || '', locked = !!state.locked[id];
      if (sl.hide && !n) return;          // the game doesn't draw these while they're empty either
      var style = 'left:' + (sl.x / W * 100) + '%;top:' + (sl.y / H * 100) + '%;width:' + (sl.w / W * 100) +
                  '%;height:' + (sl.h / H * 100) + '%;background-image:url(' + DATA.icons[c.icon] + ')';
      html += '<div class="slot s' + sl.style + (n ? ' has' : '') + (locked ? ' locked' : '') + (check[id] ? ' check' : '') +
              '" style="' + style + '" data-slot="' + esc(id) + '">' +
              (c.tier ? '<span class="tier">' + (c.tier === 'greater' ? 'G' : 'P') + '</span>' : '') +
              '<button class="lock" type="button" data-lock="' + esc(id) + '" aria-pressed="' + locked + '" title="' +
              (locked ? 'Kept: never traded away. Click to allow trading.' : 'Click to keep this: it will never be traded away.') +
              '">' + LOCK + '<span class="sr">Keep ' + esc(c.name) + '</span></button>' + input(id, n) + '</div>';
    });
    if (L.id === 'currency') {
      itemsOf('currency').forEach(function (id) {
        if (!CUR[id].tab) others += '<label>' + icon(id, 'cur-ico') + esc(CUR[id].name) + input(id, state.holdings[id] || '', 'o') + '</label>';
      });
    }
    var tab = $('tab');
    tab.style.aspectRatio = W + ' / ' + H;
    tab.setAttribute('aria-label', layoutName(L.id) + ' tab');
    tab.innerHTML = html;
    $('otherCur').innerHTML = others;
    $('clearTab').textContent = 'Clear the ' + layoutName(L.id) + ' tab';
    updateSlotTitles();
  }

  /** The row of tab buttons (and the Runes tab's pages), with how many kinds you hold in each. */
  function renderTabPick(mk) {
    var cur = groupOf(state.view);
    var worthOf = function (ids) {
      var w = 0, held = 0;
      ids.forEach(function (id) { var n = state.holdings[id] || 0; if (n) { held++; w += n * ((mk && mk.values[id]) || 0); } });
      return { held: held, w: w };
    };
    var btn = function (view, label, on, ids, cls) {
      var t = worthOf(ids), read = state.tabReads[view];
      var title = (t.held ? t.held + ' kind' + (t.held === 1 ? '' : 's') + (t.w ? ', worth about ' + fmtNum(t.w) + ' Exalted' : '') : 'Nothing entered') +
                  (read ? ' · read from a screenshot ' + agoText(read) : '');
      return '<button type="button" class="' + cls + '" data-view="' + esc(view) + '" aria-pressed="' + on + '" title="' + esc(title) + '">' + esc(label) +
             (t.held ? '<span class="tp-n">' + t.held + '</span>' : '') + '</button>';
    };
    $('tabPick').innerHTML = TAB_ORDER.filter(function (g) { return g === 'runes' ? LAYOUT.runes : LAYOUT[g]; }).map(function (g) {
      var ids = g === 'runes' ? [].concat.apply([], RUNE_PAGES.filter(function (p) { return LAYOUT[p]; }).map(itemsOf)) : itemsOf(g);
      return btn(g === 'runes' ? (state.runesPage || 'runes') : g, TAB_LABEL[g], g === cur, ids, 'tp');
    }).join('');
    var pages = $('tabPages');
    pages.hidden = cur !== 'runes';
    pages.innerHTML = cur !== 'runes' ? '' : '<span class="muted">Page:</span> ' + RUNE_PAGES.filter(function (p) { return LAYOUT[p]; }).map(function (p) {
      return btn(p, PAGE_LABEL[p], p === state.view, itemsOf(p), 'tp tp-page');
    }).join('');
    var read = state.tabReads[state.view];
    $('tabRead').textContent = read ? 'Read from a screenshot ' + agoText(read) + '.' : 'Not read from a screenshot yet.';
  }

  function updateSlotTitles() {
    var mk = prices ? market().base : null;
    document.querySelectorAll('[data-slot]').forEach(function (el) {
      var id = el.getAttribute('data-slot'), c = CUR[id], v = mk && mk.values[id];
      if (!c) return;
      el.title = c.name + (v ? ' · about ' + fmtNum(v) + ' Exalted each' : ' · no recent trades') +
                 ' · fee ' + fmtInt(c.fee) + ' gold per unit you ask for';
    });
    var total = 0, here = 0, mine = {};
    itemsOf(state.view).forEach(function (id) { mine[id] = true; });
    if (mk) Object.keys(state.holdings).forEach(function (id) {
      var v = (state.holdings[id] || 0) * (mk.values[id] || 0);
      total += v; if (mine[id]) here += v;
    });
    $('tabTotal').innerHTML = mk && total > 0 ? 'All tabs: worth about <span class="num">' + exText(total, mk) + '</span>' +
      (here > 0 && here < total - 1e-9 ? ' · this tab: <span class="num">' + exText(here, mk) + '</span>' : '') : '';
    renderTabPick(mk);
  }

  function exText(v, mk) {
    var d = mk && mk.values[DIV];
    return fmtNum(v) + ' Exalted' + (d && Math.abs(v) >= d / 2 ? ' (' + fmtNum(v / d) + ' Divine)' : '');
  }

  /* ---------- results ---------- */

  var ICONS = {
    gold: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/></svg>',
    mid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v18"/><path d="M5 7h14"/><path d="M5 7l-3 7a3.5 3.5 0 0 0 6 0z"/><path d="M19 7l-3 7a3.5 3.5 0 0 0 6 0z"/></svg>',
    cur: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/><path d="M12 7v10M9 9.5h4.5a2 2 0 0 1 0 4H10a2 2 0 0 0 0 4h5"/></svg>',
    both: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"/></svg>'
  };

  function ratioText(info, from, to) {
    if (!info) return '';
    var r = info.rate;      // units of `to` per unit of `from`
    return r >= 1 ? '1 ' + name(from) + ' ≈ ' + fmtNum(r) + ' ' + name(to)
                  : '1 ' + name(to) + ' ≈ ' + fmtNum(1 / r) + ' ' + name(from);
  }

  function hoursText(h) {
    return h < 1 ? 'within the hour' : h < 1.5 ? 'about an hour' : h < 36 ? 'about ' + Math.round(h) + ' hours' : 'about ' + Math.round(h / 24) + ' days';
  }

  function stepHtml(s, mk) {
    if (s.from === GOLD) {
      return '<li class="vendor"><span class="want"><span class="tag">Vendor</span> Buy <span class="qty">' + fmtInt(s.get) + '</span> ' +
        icon(s.to) + esc(name(s.to)) + '</span>' +
        '<span class="sub">From any vendor, at ' + fmtInt(state.vendor[s.to] || 0) + ' gold each: <b class="num">' + fmtInt(s.gold) + '</b> gold</span></li>';
    }
    var info = mk.base.info[s.from + '>' + s.to];
    var own = state.overrides.some(function (o) { return o.have === s.from && o.want === s.to; });
    var flags = '';
    var fill = info && info.perHourUnits > 0 ? s.get / info.perHourUnits : 0;
    if (mk.patient) {
      flags += '<span class="flag wait">Place it at this ratio and wait. At the usual pace of this market it fills in ' + hoursText(fill) +
        '. The gold fee is paid up front and isn’t refunded if you cancel.</span>';
    } else {
      if (info && info.perHour < QUIET) flags += '<span class="flag">Quiet market: about ' + fmtNum(info.perHour) +
        ' Exalted worth traded per hour. It may fill slowly or need a worse ratio.</span>';
      if (fill > 0.5) flags += '<span class="flag">That’s ' + (fill >= 0.95 ? 'about an hour' : 'over half an hour') +
        ' of this market’s usual trading. Expect it to fill in parts.</span>';
      else if (info && info.stockGet && s.get > info.stockGet) flags += '<span class="flag">You’re asking for more than the most stock seen (' +
        fmtInt(info.stockGet) + '). The order may fill in parts.</span>';
    }
    return '<li><span class="want"><span class="tag">I want</span> <span class="qty">' + fmtInt(s.get) + '</span> ' + icon(s.to) + esc(name(s.to)) +
      ' <span class="tag">I have</span> ' + icon(s.from) + esc(name(s.from)) + '</span>' +
      '<span class="sub">Pay about <b class="num">' + fmtInt(s.give) + '</b> ' + esc(name(s.from)) +
      (own ? ' (your own ratio)' : mk.patient && info ? ' · fair ratio; recent trades: ' + esc(ratioText(info, s.from, s.to)) :
       info ? ' · recent trades: ' + esc(ratioText(info, s.from, s.to)) : '') +
      ' · fee <b class="num">' + fmtInt(s.gold) + '</b> gold</span>' + flags + '</li>';
  }

  function payHtml(r, plan) {
    var fee = +state.itemGold || 0;
    return '<li class="pay"><span class="want"><span class="tag">Buy the item</span> <span class="qty">' + fmtInt(r.price) + '</span> ' +
      icon(r.target) + esc(name(r.target)) + '</span>' +
      (plan.fromHeld && plan.steps.length ? '<span class="sub">' + fmtInt(plan.fromHeld) + ' of it from what you already have.</span>' : '') +
      (fee ? '<span class="sub">Plus the listing’s fee: <b class="num">' + fmtInt(fee) + '</b> gold</span>' : '') + '</li>';
  }

  function planCard(kind, title, why, plan, r, mk, best) {
    var change = Object.keys(plan.leftover).map(function (id) {
      return '<span class="num">' + fmtInt(plan.leftover[id]) + '</span> ' + esc(name(id));
    });
    var loss = plan.loss;
    return '<article class="plan' + (kind === 'both' ? ' pick' : '') + '">' +
      '<div class="plan-top"><span class="plan-ico">' + ICONS[kind] + '</span><div><h3>' + esc(title) + '</h3><div class="why">' + why + '</div></div></div>' +
      '<div class="stats">' +
        '<div class="stat' + (best === 'gold' ? ' best' : '') + '"><div class="k">Gold</div><div class="v">' + fmtInt(plan.gold) + '</div>' +
          (plan.goldShort ? '<div class="s" style="color:var(--warn)">' + fmtInt(plan.goldShort) + ' more than you have</div>' :
           plan.vendorGold ? '<div class="s">' + fmtInt(plan.vendorGold) + ' at vendors</div>' :
           (+state.itemGold ? '<div class="s">incl. item fee</div>' : '')) + '</div>' +
        '<div class="stat' + (best === 'loss' ? ' best' : '') + '"><div class="k">' + (loss < 0 ? 'Value gained' : 'Value lost') + '</div><div class="v">' +
          fmtNum(Math.abs(loss)) + '</div><div class="s">Exalted' + (mk.base.values[DIV] && Math.abs(loss) >= mk.base.values[DIV] / 2 ?
          ' · ' + fmtNum(Math.abs(loss) / mk.base.values[DIV]) + ' Divine' : '') + '</div></div>' +
        '<div class="stat"><div class="k">Steps</div><div class="v">' + plan.trades + '</div></div>' +
      '</div>' +
      '<ol class="steps">' + plan.steps.map(function (s) { return stepHtml(s, mk); }).join('') + payHtml(r, plan) + '</ol>' +
      (change.length ? '<div class="change">Change you keep: ' + change.join(', ') + '</div>' : '') +
      '</article>';
  }

  function routeSummary(plan) {
    if (!plan.steps.length) return 'Pay from what you have';
    return plan.steps.map(function (s) { return (s.from === GOLD ? 'Gold (vendor)' : name(s.from)) + ' → ' + name(s.to); }).join(', ');
  }

  function renderResults() {
    var out = $('results'), more = $('moreChoices');
    var price = int(state.price);
    more.hidden = true;
    if (!prices) { out.innerHTML = '<div class="empty">Load prices to see routes.</div>'; return; }
    if (!price) { out.innerHTML = '<div class="empty">Enter the item’s price on the left to see your routes.</div>'; return; }
    var mk = market();
    var holdings = {};
    Object.keys(state.holdings).forEach(function (id) { if (state.holdings[id] > 0) holdings[id] = state.holdings[id]; });
    var r = PL.plan({ market: mk.m, holdings: holdings, target: state.target, price: price, locked: state.locked,
                      hubs: state.hubs, goldHeld: state.goldHeld === '' ? undefined : int(state.goldHeld),
                      itemGold: int(state.itemGold), maxSteps: state.maxSteps, useGold: !!state.useVendor });
    var head = '<div class="res-head"><h2>Routes to ' + fmtInt(price) + ' ' + esc(name(state.target)) + '</h2>' +
      '<span class="res-sum">' + (r.need ? 'You need ' + fmtInt(r.need) + ' more' + (r.fromHeld ? ' (you have ' + fmtInt(r.fromHeld) + ')' : '') + '.' :
      'You already have enough.') + '</span></div>';
    if (r.shortfall) {
      var v = mk.base.values[state.target];
      var sf = r.shortfall;
      out.innerHTML = head + '<div class="empty short"><b>Not enough to trade.</b> ' +
        (sf.missing > 0 ? 'Everything unlocked in your tabs can buy about ' + fmtInt(sf.canGet) + ' of the ' + fmtInt(r.need) + ' ' + esc(name(state.target)) +
           ' you need' + (v ? ' (short by about ' + exText(sf.missing * v, mk.base) + ')' : '') + '.'
         : 'On paper, everything unlocked in your tabs is worth about enough, but the exchange’s ratios and fees eat the last bit: no route reaches ' +
           fmtInt(r.need) + ' ' + esc(name(state.target)) + '.') +
        ' Unlock something, add more to your tabs, allow more steps, or check that what you hold has traded recently.' +
        (!state.useVendor || !int(state.goldHeld) ? ' Gold can cover the gap too: enter your gold and allow vendor purchases.' :
         ' Vendor purchases are limited by how much of each market trades per hour; waiting for fills allows bigger orders.') + '</div>';
      return;
    }
    var g = r.plans.gold, c = r.plans.currency, mid = r.plans.middle, cards = '';
    if (!r.need) {
      cards = planCard('both', 'Just buy it', 'You hold enough ' + esc(name(state.target)) + '. No exchange needed.', g, r, mk, '');
    } else if (g.key === c.key) {
      cards = planCard('both', 'Best route', 'Cheapest in gold and loses the least value. Nothing to trade off this time.', g, r, mk, '');
    } else {
      cards = planCard('gold', 'Least gold', 'Spends the least gold. Uses up ' + fmtNum(g.loss - c.loss) + ' Exalted more of your currency than the currency route.', g, r, mk, 'gold');
      if (mid) cards += planCard('mid', 'Middle ground', 'Gives up some of each to save on both.', mid, r, mk, '');
      cards += planCard('cur', 'Least currency lost', 'Keeps the most of your currency' + (c.vendorGold ? ', paying with gold where it can' : '') +
        '. Costs ' + fmtInt(c.gold - g.gold) + ' more gold than the gold route.', c, r, mk, 'loss');
    }
    var note = r.need && g.key !== c.key && !mid ? '<div class="same-note">No middle ground here: these two routes are the only ones worth considering.</div>' : '';
    out.innerHTML = head + '<div class="plans">' + cards + '</div>' + note;
    if (r.frontier.length > 1) {
      more.hidden = false;
      $('frontier').innerHTML = '<table><thead><tr><th>Route</th><th class="n">Gold</th><th class="n">Value lost (Exalted)</th><th class="n">Steps</th></tr></thead><tbody>' +
        r.frontier.map(function (p) {
          return '<tr><td>' + esc(routeSummary(p)) + '</td><td class="n">' + fmtInt(p.gold) + '</td><td class="n">' + fmtNum(p.loss) + '</td><td class="n">' + p.trades + '</td></tr>';
        }).join('') + '</tbody></table>';
    }
  }

  /* ---------- price outlook and tips ---------- */

  var hist = window.POE2_HISTORY || null;
  var outlookCache = null;
  var charts = {};       // chart id -> points, for the hover readout

  function pct(x, signed) {
    var v = x * 100, a = Math.abs(v);
    var t = (a >= 10 ? Math.round(a) : a.toFixed(1)) + '%';
    return signed === false ? t : (v > 0.05 ? '+' : v < -0.05 ? '−' : '') + t;
  }

  /** Forecasts for every currency with enough history in this league, cached per league. */
  function outlooks() {
    var league = currentLeague();
    if (!hist || !FC) return null;
    if (outlookCache && outlookCache.league === league) return outlookCache;
    var h = MK.hourly(hist, league);
    if (!h || h.hours.length < 12) { outlookCache = { league: league, none: true, hours: h ? h.hours.length : 0 }; return outlookCache; }
    // The busiest currencies over the last day, by Exalted worth traded.
    var busy = Object.keys(h.volume).filter(function (id) { return id !== EX && CUR[id]; })
      .map(function (id) { return [id, h.volume[id].slice(-24).reduce(function (a, b) { return a + b; }, 0)]; })
      .sort(function (a, b) { return b[1] - a[1]; }).map(function (x) { return x[0]; });
    var prm = FC.choose(h, busy.slice(0, 8));
    var list = {};
    Object.keys(h.values).forEach(function (id) {
      if (id === EX || !CUR[id]) return;
      var o = FC.outlook(h, id, prm);
      if (o) list[id] = o;
    });
    // Cards: Divine, Chaos and the 4 busiest others whose forecasts aren't too jumpy to mean anything.
    var shown = [DIV, CHAOS].filter(function (id) { return list[id]; })
      .concat(busy.filter(function (id) { return MONEY.indexOf(id) < 0 && FC.usable(list[id]); }).slice(0, 4));
    outlookCache = { league: league, hourly: h, list: list, shown: shown, prm: prm, hours: h.hours.length };
    return outlookCache;
  }

  /** "buy 16,847 Scroll of Wisdom from a vendor (421,175 gold), trade them for 24 Chaos Orb, then for 1 Divine Orb" */
  function routeText(steps) {
    return steps.map(function (st, i) {
      if (st.from === GOLD) return 'buy <b class="num">' + fmtInt(st.get) + '</b> ' + esc(name(st.to)) + ' from a vendor (' + fmtInt(st.gold) + ' gold)';
      var lead = i === 0 ? 'trade <b class="num">' + fmtInt(st.give) + '</b> ' + esc(name(st.from)) + ' for ' : (i === 1 && steps[0].from === GOLD ? 'trade them for ' : 'then for ');
      return lead + '<b class="num">' + fmtInt(st.get) + '</b> ' + esc(name(st.to)) + ' (fee ' + fmtInt(st.gold) + ' gold)';
    }).join(', ');
  }

  function moveText(o, key) {
    var f = o[key], lo = f.lo / o.now - 1, hi = f.hi / o.now - 1;
    var dir = f.change > 0.005 ? 'rise about ' + pct(f.change, false) : f.change < -0.005 ? 'fall about ' + pct(-f.change, false) : 'stay about the same';
    return dir + ' (probably between ' + pct(lo) + ' and ' + pct(hi) + ')';
  }

  function tipsHtml(ol, mk) {
    var holdings = {};
    Object.keys(state.holdings).forEach(function (id) { if (state.holdings[id] > 0) holdings[id] = state.holdings[id]; });
    var gold = state.useVendor ? int(state.goldHeld) : 0;
    var adv = FC.advise({ P: PL, market: mk.m, outlooks: ol.list, holdings: holdings, locked: state.locked,
                          goldHeld: gold, goldKeep: int(state.goldKeep), maxSteps: state.maxSteps,
                          majors: MONEY, exalted: EX, horizon: 72 });
    var out = [];
    var t = adv.gold;
    if (t) {
      var o = ol.list[t.to];
      out.push('<li class="tip"><span class="kicker">Gold</span><h3>Turn spare gold into ' + esc(name(t.to)) + '</h3>' +
        '<p>' + routeText(t.route.steps).replace(/^./, function (c) { return c.toUpperCase(); }) + '. ' +
        'That’s about <b class="num">' + fmtInt(t.goldPerEx) + '</b> gold per Exalted of value' +
        ' (<b class="num">' + fmtInt(t.route.gold) + '</b> gold in all, fees included).</p>' +
        '<p>' + (t.to === EX ? 'Exalted is the measuring stick for these forecasts, so it’s the steady choice.' :
          esc(name(t.to)) + ' is expected to ' + moveText(o, 'h72') + ' against Exalted over the next 3 days.' +
          (t.trusted ? '' : ' Its forecast hasn’t beaten “no change” so far, so treat that part as a guess.')) + '</p>' +
        (t.capped ? '<p class="muted">That’s as much as these markets usually take in ' + hoursText(mk.capHours) +
          ', so it doesn’t use all your spare gold. Repeat it later for more.</p>' : '') +
        '<p class="muted">Keeps at least ' + fmtInt(int(state.goldKeep)) + ' gold for fees and respecs (change it below).</p></li>');
    } else if (!state.useVendor) {
      out.push('<li class="tip quiet"><span class="kicker">Gold</span><p>Vendor purchases are switched off (step 3), so there’s no gold tip.</p></li>');
    } else if (!int(state.goldHeld)) {
      out.push('<li class="tip quiet"><span class="kicker">Gold</span><p>Enter the gold you have (step 1) to see what it could become. ' +
        (adv.goldWorth ? 'Right now gold buys currency at about <b class="num">' + fmtInt(1 / adv.goldWorth) + '</b> gold per Exalted, through vendor Scrolls of Wisdom.' : '') + '</p></li>');
    } else if (int(state.goldHeld) <= int(state.goldKeep)) {
      out.push('<li class="tip quiet"><span class="kicker">Gold</span><p>You have no gold beyond the ' + fmtInt(int(state.goldKeep)) + ' you asked to keep.</p></li>');
    }
    adv.swaps.slice(0, 3).forEach(function (w) {
      var from = ol.list[w.from];
      out.push('<li class="tip"><span class="kicker">Swap</span><h3>Swap ' + esc(name(w.from)) + ' for ' + esc(name(w.to)) +
        ', if you won’t need it for your build in the next 3 days</h3>' +
        '<p>' + (w.from === EX ? esc(name(w.to)) + ' is expected to ' + moveText(ol.list[w.to], 'h72') :
          w.to === EX ? esc(name(w.from)) + ' is expected to ' + moveText(from, 'h72') :
          esc(name(w.from)) + ' is expected to ' + moveText(from, 'h72') + ', and ' + esc(name(w.to)) + ' to ' + moveText(ol.list[w.to], 'h72') + ',') +
        ' against Exalted over the next 3 days.</p>' +
        '<p>' + routeText(w.route.steps).replace(/^./, function (c) { return c.toUpperCase(); }) + '. ' +
        'The trades cost about <b class="num">' + fmtNum(w.cost) + '</b> Exalted (value lost, plus the gold at what vendor gold buys). ' +
        'Expected gain: about <b class="num">' + fmtNum(w.gain) + '</b> Exalted, about ' + Math.round(w.chance * 100) + '% likely to come out ahead.' +
        (w.trusted ? '' : ' One of these forecasts hasn’t beaten “no change” so far: treat it as a guess.') + '</p></li>');
    });
    if (!adv.swaps.length) {
      out.push('<li class="tip quiet"><span class="kicker">Swaps</span><p>' + (Object.keys(holdings).length ?
        'No swap between your currencies and Divine, Exalted or Chaos looks worth it right now: either the expected moves are smaller than the trading costs, or the forecasts aren’t sure enough (a swap needs at least a 65% chance of coming out ahead).' :
        'Fill in your currency tab to get swap tips for what you hold.') + '</p></li>');
    }
    return '<ul class="tips">' + out.join('') + '</ul>';
  }

  /* One small chart per currency: hourly value (solid), forecast (dashed) with its 80% range (shaded). */
  var CW = 340, CH = 168, PL_ = 46, PR = 12, PT = 12, PB = 24;

  function niceLogTicks(lo, hi) {
    var steps = [1, 2, 5], ticks = [];
    for (var e = Math.floor(Math.log10(lo)) - 1; e <= Math.ceil(Math.log10(hi)) + 1; e++) {
      steps.forEach(function (k) { var v = k * Math.pow(10, e); if (v >= lo && v <= hi) ticks.push(v); });
    }
    if (ticks.length > 5) ticks = ticks.filter(function (v) { return /^1|^5/.test(v.toPrecision(1)); });
    if (ticks.length > 5) ticks = ticks.filter(function (v) { return /^1/.test(v.toPrecision(1)); });
    if (ticks.length < 2) ticks = [lo, Math.sqrt(lo * hi), hi];
    return ticks;
  }

  function tickText(v) {
    return v >= 10000 ? Math.round(v / 1000) + 'K' : v >= 100 ? fmtInt(v) : v >= 1 ? +v.toPrecision(2) + '' : +v.toPrecision(2) + '';
  }

  function chartSvg(cid, o) {
    var pts = o.points, path = o.path;
    var t0 = pts[0].t, t1 = path[path.length - 1].t, tNow = path[0].t;
    var vals = pts.map(function (p) { return p.v; }).concat(path.map(function (p) { return p.lo; }), path.map(function (p) { return p.hi; }));
    var lo = Math.min.apply(null, vals) * 0.95, hi = Math.max.apply(null, vals) * 1.05;
    var X = function (t) { return PL_ + (t - t0) / (t1 - t0) * (CW - PL_ - PR); };
    var Y = function (v) { return PT + (Math.log(hi) - Math.log(v)) / (Math.log(hi) - Math.log(lo)) * (CH - PT - PB); };
    var g = '';
    niceLogTicks(lo, hi).forEach(function (v) {
      var y = Y(v).toFixed(1);
      g += '<line class="grid" x1="' + PL_ + '" x2="' + (CW - PR) + '" y1="' + y + '" y2="' + y + '"/>' +
           '<text class="tick" x="' + (PL_ - 6) + '" y="' + y + '" dy="0.32em" text-anchor="end">' + tickText(v) + '</text>';
    });
    // Day labels at local midnight.
    var d = new Date(t0 * 1000); d.setHours(24, 0, 0, 0);
    for (; d.getTime() / 1000 < t1; d.setDate(d.getDate() + 1)) {
      var x = X(d.getTime() / 1000);
      if (x < PL_ + 14 || x > CW - PR - 14) continue;
      g += '<line class="grid" x1="' + x.toFixed(1) + '" x2="' + x.toFixed(1) + '" y1="' + PT + '" y2="' + (CH - PB) + '"/>' +
           '<text class="tick" x="' + x.toFixed(1) + '" y="' + (CH - 7) + '" text-anchor="middle">' + d.toLocaleDateString([], { weekday: 'short' }) + '</text>';
    }
    var band = path.map(function (p) { return X(p.t).toFixed(1) + ',' + Y(p.hi).toFixed(1); }).join(' ') + ' ' +
               path.slice().reverse().map(function (p) { return X(p.t).toFixed(1) + ',' + Y(p.lo).toFixed(1); }).join(' ');
    var line = pts.map(function (p) { return X(p.t).toFixed(1) + ',' + Y(p.v).toFixed(1); }).join(' ');
    var fut = path.map(function (p) { return X(p.t).toFixed(1) + ',' + Y(p.mean).toFixed(1); }).join(' ');
    var xn = X(tNow), yn = Y(path[0].mean), end = path[path.length - 1];
    charts[cid] = { o: o, X: X, Y: Y, t0: t0, t1: t1,
      all: pts.map(function (p) { return { t: p.t, v: p.v }; }).concat(path.slice(1).map(function (p) { return { t: p.t, v: p.mean, lo: p.lo, hi: p.hi }; })) };
    return '<svg class="chart" id="' + cid + '" viewBox="0 0 ' + CW + ' ' + CH + '" role="img" tabindex="0" aria-label="' +
      esc(name(o.id) + ' in Exalted: about ' + fmtNum(o.now) + ' now, forecast ' + fmtNum(o.h72.mean) + ' in 3 days') + '">' +
      g + '<line class="grid now" x1="' + xn.toFixed(1) + '" x2="' + xn.toFixed(1) + '" y1="' + PT + '" y2="' + (CH - PB) + '"/>' +
      '<polygon class="band" points="' + band + '"/>' +
      '<polyline class="hist" points="' + line + '"/>' +
      '<polyline class="fut" points="' + fut + '"/>' +
      '<circle class="dot" cx="' + xn.toFixed(1) + '" cy="' + yn.toFixed(1) + '" r="4"/>' +
      '<text class="lab" x="' + (CW - PR) + '" y="' + Math.max(PT + 8, Y(end.mean) - 8).toFixed(1) + '" text-anchor="end">' + tickText(end.mean) + '</text>' +
      '<line class="cross" x1="0" x2="0" y1="' + PT + '" y2="' + (CH - PB) + '" visibility="hidden"/>' +
      '<circle class="hover" r="4" visibility="hidden"/>' +
      '</svg>';
  }

  function recordText(r) {
    if (!r || !r.n) return 'No track record yet: it needs two days of this league’s history.';
    return 'Track record: its 24-hour forecasts missed by about ' + pct(r.errModel, false) + ' on average; guessing “no change” missed by ' +
      pct(r.errNaive, false) + '.' + (r.calls ? ' Right direction ' + r.hits + ' of ' + r.calls + ' times.' : '');
  }

  function renderOutlook() {
    var box = $('outlook'), body = $('olBody');
    if (!box) return;
    charts = {};
    if (!prices) { box.hidden = true; return; }
    box.hidden = false;
    var ol = outlooks();
    if (!ol) {
      body.innerHTML = HOSTED ? '<div class="empty">No price history loaded. Reload the page in a minute.</div>' :
        '<div class="empty">No price history loaded. Double-click <code>Refresh prices.cmd</code>: it now also saves a week of hourly history (<code>history.js</code>) for this outlook. Then reload the page (F5).</div>';
      return;
    }
    if (ol.none) {
      body.innerHTML = '<div class="empty">Not enough history for this league yet (' + ol.hours + ' hours). Forecasts start after 12 hours of trading.</div>';
      return;
    }
    var mk = market();
    var fade = { 0.9: 'within a day', 0.95: 'over about a day', 0.98: 'over two to three days' }[ol.prm.damp] || '';
    var head = '<p class="ol-sum">From ' + ol.hours + ' hours of this league’s trading. Values are in Exalted, so Exalted itself is the flat line everything is measured against. ' +
      'Each forecast starts from the latest prices, follows the recent trend, and lets it fade ' + fade + '. How closely it follows and how fast it fades are the settings that would have predicted this league best so far' +
      (ol.prm.n ? '; across the busiest currencies they missed ' + (ol.prm.skill > 0 ? Math.round(ol.prm.skill * 100) + '% less than guessing “no change”' :
        'more than guessing “no change”, so treat these as weak hints') : '') + '.</p>';
    var cards = ol.shown.map(function (id, i) {
      var o = ol.list[id], cid = 'olc' + i;
      return '<article class="ol-card"><div class="ol-top">' + icon(id, 'cur-ico') + '<div><h3>' + esc(name(id)) + '</h3>' +
        '<div class="muted small">in Exalted · ' + pct(o.perDay) + ' in the last 24 hours</div></div>' +
        '<div class="ol-now"><span class="v">' + fmtNum(o.now) + '</span><span class="muted small">now</span></div></div>' +
        '<div class="ol-fc"><div><span class="k">In 24 hours</span><span><b class="num">' + fmtNum(o.h24.mean) + '</b> <span class="muted">(' + fmtNum(o.h24.lo) + '–' + fmtNum(o.h24.hi) + ')</span></span></div>' +
        '<div><span class="k">In 3 days</span><span><b class="num">' + fmtNum(o.h72.mean) + '</b> <span class="muted">(' + fmtNum(o.h72.lo) + '–' + fmtNum(o.h72.hi) + ')</span></span></div></div>' +
        '<div class="chart-box">' + chartSvg(cid, o) + '<div class="tip-box" id="' + cid + 't" hidden></div></div>' +
        '<p class="hint">' + recordText(o.record) + '</p></article>';
    }).join('');
    var wasOpen = !!(body.querySelector('details.ol-table') || {}).open;
    body.innerHTML = head +
      '<h3 class="ol-h">Tips for your currency</h3>' + tipsHtml(ol, mk) +
      '<p class="hint">Forecasts carry recent trends forward. A patch, a hotfix or a big streamer’s build can turn a market within hours, so treat these as hints, not promises. They only suggest moving into Divine, Exalted or Chaos, the currencies people save in.</p>' +
      '<h3 class="ol-h">Where prices are heading</h3>' +
      '<p class="hint">Solid line: the value each hour. Dashed line: the forecast. Shaded: where it will probably land. “Probably” means 8 times out of 10. The scale is proportional: each gridline step is the same % change.</p>' +
      '<div class="ol-grid">' + cards + '</div>' +
      '<details class="more ol-table"' + (wasOpen ? ' open' : '') + '><summary>Every forecast as a table</summary>' +
      '<div class="olt-opts"><label>Show values in <select id="olUnit">' + [EX, CHAOS, DIV].map(function (u) {
        return '<option value="' + esc(u) + '"' + (u === state.olUnit ? ' selected' : '') + '>' + esc(name(u)) + '</option>'; }).join('') + '</select></label>' +
      '<label>Find <input id="olFind" type="search" autocomplete="off" placeholder="name" value="' + esc(olFind) + '"></label>' +
      '<span class="hint">Click a column heading to sort by it; click again to reverse.</span></div>' +
      '<div id="olTable">' + olTableHtml(ol) + '</div></details>';
  }

  /*
   * "Every forecast as a table": sortable by any column, in Exalted, Chaos or Divine. Converting a forecast
   * into another currency divides by that currency's own forecast (its range is left out, so ranges in
   * Chaos or Divine are a little narrower than they should be).
   */
  var olFind = '';
  var OL_SORT_DEFAULT = { name: 1, now: -1, day: -1, h24: -1, h72: -1, miss: 1 };

  function olTableHtml(ol) {
    var unit = state.olUnit && (state.olUnit === EX || ol.list[state.olUnit]) ? state.olUnit : EX;
    var U = unit === EX ? null : ol.list[unit];
    var one = { mean: 1, lo: 1, hi: 1, change: 0 };
    var conv = function (o, id) {                     // one outlook, in `unit`
      var ok = FC.usable(o);
      if (id === unit) return { now: 1, day: 0, h24: one, h72: one, rec: null, ok: true, self: true };   // the measuring stick
      if (!U) return { now: o.now, day: o.perDay, h24: o.h24, h72: o.h72, rec: o.record, ok: ok };
      var at = function (k) {
        var m = U[k].mean;
        return { mean: o[k].mean / m, lo: o[k].lo / m, hi: o[k].hi / m, change: (1 + o[k].change) / (1 + U[k].change) - 1 };
      };
      return { now: o.now / U.now, day: (1 + o.perDay) / (1 + U.perDay) - 1, h24: at('h24'), h72: at('h72'), rec: o.record, ok: ok };
    };
    var rows = Object.keys(ol.list).map(function (id) { return { id: id, v: conv(ol.list[id], id) }; });
    if (U) {
      // Exalted itself, seen from the chosen currency: 1 / that currency.
      var inv = function (k) { return { mean: 1 / U[k].mean, lo: 1 / U[k].hi, hi: 1 / U[k].lo, change: 1 / (1 + U[k].change) - 1 }; };
      rows.push({ id: EX, v: { now: 1 / U.now, day: 1 / (1 + U.perDay) - 1, h24: inv('h24'), h72: inv('h72'), rec: null, ok: true } });
    }
    var q = olFind.trim().toLowerCase();
    if (q) rows = rows.filter(function (r) { return name(r.id).toLowerCase().indexOf(q) >= 0; });
    var sort = state.olSort && OL_SORT_DEFAULT[state.olSort.key] ? state.olSort : { key: 'name', dir: 1 };
    var key = function (r) {
      var v = r.v;
      switch (sort.key) {
        case 'now': return v.now;
        case 'day': return v.day;
        case 'h24': return v.ok ? v.h24.change : null;  // too jumpy: sorted last
        case 'h72': return v.ok ? v.h72.change : null;
        case 'miss': return v.rec && v.rec.n ? v.rec.errModel / Math.max(1e-9, v.rec.errNaive) : null;
        default: return null;
      }
    };
    rows.sort(function (a, b) {
      if (sort.key === 'name') return sort.dir * name(a.id).localeCompare(name(b.id));
      var ka = key(a), kb = key(b);
      if (ka === null && kb === null) return name(a.id).localeCompare(name(b.id));
      if (ka === null) return 1;                       // rows with nothing to sort by go last
      if (kb === null) return -1;
      return sort.dir * (ka - kb) || name(a.id).localeCompare(name(b.id));
    });
    var val = function (x) { return Math.abs(x) >= 0.01 || x === 0 ? fmtNum(x) : String(+x.toPrecision(2)); };
    var cell = function (f) {
      return '<b class="num">' + val(f.mean) + '</b> <span class="chg">' + pct(f.change) + '</span>' +
        (f.hi > f.lo ? '<span class="muted rng">' + val(f.lo) + '–' + val(f.hi) + '</span>' : '');
    };
    var jumpy = 0;
    var th = function (k, label, cls, title) {
      var on = sort.key === k, dir = on ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none';
      return '<th class="' + (cls || '') + '" aria-sort="' + dir + '"><button type="button" class="th-sort" data-olsort="' + k + '"' +
             (title ? ' title="' + esc(title) + '"' : '') + '>' + label + '<span class="arr" aria-hidden="true">' + (on ? (sort.dir > 0 ? '▲' : '▼') : '') + '</span></button></th>';
    };
    var uName = unit === EX ? 'Exalted' : name(unit);
    var body = rows.map(function (r) {
      var v = r.v, rec = v.rec;
      if (!v.ok) jumpy++;
      return '<tr><td>' + icon(r.id, 'cur-ico') + esc(name(r.id)) + (v.self ? ' <span class="muted">(the measuring stick)</span>' : '') + '</td>' +
        '<td class="n">' + val(v.now) + '</td><td class="n">' + pct(v.day) + '</td>' +
        (v.ok ? '<td class="n">' + cell(v.h24) + '</td><td class="n">' + cell(v.h72) + '</td>'
              : '<td class="n muted jumpy" colspan="2">Too jumpy to forecast</td>') +
        '<td class="n">' + (rec && rec.n ? pct(rec.errModel, false) + ' vs ' + pct(rec.errNaive, false) : '–') + '</td></tr>';
    }).join('');
    return '<p class="hint">' + fmtInt(rows.length) + ' item' + (rows.length === 1 ? '' : 's') + ', values in ' + esc(uName) +
      (U ? ' (converted with ' + esc(name(unit)) + '’s own forecast; ranges leave out its uncertainty, so they are a little too narrow)' : '') + '.</p>' +
      '<div class="table-wrap"><table class="olt"><thead><tr>' + th('name', 'Item') + th('now', 'Now (' + esc(uName) + ')', 'n') +
      th('day', 'Last 24 hours', 'n') + th('h24', 'In 24 hours', 'n', 'Sorts by the expected change') + th('h72', 'In 3 days', 'n', 'Sorts by the expected change') +
      th('miss', '24-hour miss: forecast vs no change', 'n', 'Sorts by how much better than “no change” the forecast has been') +
      '</tr></thead><tbody>' + (body || '<tr><td colspan="6" class="muted">No item matches.</td></tr>') + '</tbody></table></div>' +
      '<p class="hint">Forecast cells: the expected value, its change from now, and the range it will land in 8 times out of 10.' +
      (jumpy ? ' “Too jumpy to forecast” (' + fmtInt(jumpy) + ' here): markets that trade so rarely that the 3-day range spans more than ' +
        FC.JUMPY_RANGE + ' times from low to high, or the forecast moves more than ' + FC.JUMPY_MOVE + ' times either way. ' +
        'A trend from a few trades a day means nothing, so these are sorted last and never used for tips.' : '') + '</p>';
  }

  /** Hover or keyboard: a crosshair and a readout of the nearest hour. */
  function chartPoint(svg, idx) {
    var c = charts[svg.id];
    if (!c) return;
    var p = c.all[idx], tip = document.getElementById(svg.id + 't');
    var x = c.X(p.t), y = c.Y(p.v);
    var cross = svg.querySelector('.cross'), dot = svg.querySelector('.hover');
    cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', x); dot.setAttribute('cy', y); dot.setAttribute('visibility', 'visible');
    svg.dataset.idx = idx;
    var when = new Date(p.t * 1000).toLocaleString([], { weekday: 'short', hour: 'numeric' });
    tip.textContent = '';
    var v = document.createElement('b'); v.className = 'num'; v.textContent = fmtNum(p.v) + ' Exalted';
    var w = document.createElement('span'); w.textContent = (p.lo ? ' forecast · ' : ' · ') + when;
    tip.appendChild(v); tip.appendChild(w);
    if (p.lo) { var r = document.createElement('div'); r.className = 'muted'; r.textContent = 'Probably ' + fmtNum(p.lo) + ' to ' + fmtNum(p.hi); tip.appendChild(r); }
    tip.hidden = false;
    var box = svg.getBoundingClientRect(), k = box.width / CW;
    tip.style.left = Math.min(Math.max(0, x * k - 70), box.width - 150) + 'px';
  }
  function chartOff(svg) {
    var tip = document.getElementById(svg.id + 't');
    if (tip) tip.hidden = true;
    svg.querySelector('.cross').setAttribute('visibility', 'hidden');
    svg.querySelector('.hover').setAttribute('visibility', 'hidden');
  }
  function nearest(c, t) {
    var best = 0, bd = Infinity;
    c.all.forEach(function (p, i) { var d = Math.abs(p.t - t); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  function wireCharts() {
    var root = $('outlook');
    root.addEventListener('pointermove', function (e) {
      var svg = e.target.closest && e.target.closest('svg.chart');
      if (!svg || !charts[svg.id]) return;
      var c = charts[svg.id], box = svg.getBoundingClientRect();
      var x = (e.clientX - box.left) / box.width * CW;
      var t = c.t0 + (x - PL_) / (CW - PL_ - PR) * (c.t1 - c.t0);
      chartPoint(svg, nearest(c, t));
    });
    root.addEventListener('pointerout', function (e) {
      var svg = e.target.closest && e.target.closest('svg.chart');
      if (svg && !svg.contains(e.relatedTarget)) chartOff(svg);
    });
    root.addEventListener('focusin', function (e) {
      if (e.target.matches && e.target.matches('svg.chart') && charts[e.target.id]) {
        var c = charts[e.target.id];
        chartPoint(e.target, nearest(c, c.o.path[0].t));
      }
    });
    root.addEventListener('focusout', function (e) { if (e.target.matches && e.target.matches('svg.chart')) chartOff(e.target); });
    root.addEventListener('keydown', function (e) {
      var svg = e.target;
      if (!svg.matches || !svg.matches('svg.chart') || !charts[svg.id]) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      var c = charts[svg.id], i = +svg.dataset.idx || 0;
      chartPoint(svg, Math.max(0, Math.min(c.all.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1))));
    });
  }

  /* ---------- buying items to salvage ---------- */

  /** What gold buys through vendor Scrolls of Wisdom, in gold per Exalted (the best of Divine, Exalted, Chaos). */
  var goldRateCache = null;
  function goldPerExViaVendor() {
    var mk = market();
    if (goldRateCache && goldRateCache.key === mk.key + '|' + state.maxSteps) return goldRateCache.rate;
    var best = 0;
    MONEY.forEach(function (b) {
      var c = PL.convert(mk.m, GOLD, 1e9, b, Math.max(2, state.maxSteps), 0);
      if (c && c.got) { var r = c.gold / (c.got * mk.m.value(b)); if (!best || r < best) best = r; }
    });
    goldRateCache = { key: mk.key + '|' + state.maxSteps, rate: best };
    return best;
  }

  // What one item gives when you destroy it. Shards: 10 make the orb (game files: a full stack of 10 becomes
  // the orb). What each item gives is from the community wiki (written for Early Access): the Salvage Bench
  // gives 1 Artificer's Shard per socket and 1 quality currency per 5% quality; disenchanting at a vendor
  // gives 1 shard by rarity (the game's disenchant table lists the same three shards).
  var SALVAGE_GROUPS = [
    { title: 'Salvage Bench: sockets', note: '1 Artificer’s Shard per socket; 10 shards make an Artificer’s Orb', kinds: [
      { what: 'Item with 1 socket', gives: '1 Artificer’s Shard', id: ARTIFICER, amount: 0.1 },
      { what: 'Item with 2 sockets', gives: '2 Artificer’s Shards', id: ARTIFICER, amount: 0.2 }] },
    { title: 'Salvage Bench: quality', note: '1 per 5% quality, sometimes 1 extra in between', quality: true, kinds: [
      { what: 'Armour', id: C_ + 'CurrencyArmourQuality' },
      { what: 'Martial weapon', id: C_ + 'CurrencyWeaponQuality' },
      { what: 'Wand, staff or sceptre', id: C_ + 'CurrencyMagicQuality' }] },
    { title: 'Salvage Bench: quality and sockets together', note: 'you get both', quality: true, sockets: true, kinds: [
      { what: 'Armour', id: C_ + 'CurrencyArmourQuality' },
      { what: 'Martial weapon', id: C_ + 'CurrencyWeaponQuality' }] },
    { title: 'Disenchanting at a vendor', note: '1 shard by rarity; 10 shards make the orb', kinds: [
      { what: 'Magic item', gives: '1 Transmutation Shard', id: C_ + 'CurrencyUpgradeToMagic', amount: 0.1 },
      { what: 'Rare item', gives: '1 Regal Shard (2 with 6 or more modifiers, which may be a bug)', id: C_ + 'CurrencyUpgradeMagicToRare', amount: 0.1 },
      { what: 'Unique item', gives: '1 Chance Shard', id: C_ + 'CurrencyUpgradeRandomly', amount: 0.1 }] }
  ];
  // Currencies to quote "the most to pay" in, most familiar first.
  var QUOTE_IN = [EX, DIV, CHAOS, C_ + 'CurrencyUpgradeToRare', C_ + 'CurrencyUpgradeMagicToRare', C_ + 'CurrencyAddModToMagic',
                  C_ + 'CurrencyUpgradeToMagic'];

  function plainNum(v) { return (+(+v).toPrecision(4)).toLocaleString(); }      // 0.2, not 0.200

  // Selling what you salvage: 'best' tries Divine, Chaos and Exalted for each part and takes whichever pays most.
  var SELL_BEST = 'best';
  function sellTargets() { var s = state.salvage.sellTo; return s === SELL_BEST ? MONEY : s && CUR[s] ? s : null; }
  function sellLabel() { var s = state.salvage.sellTo; return s === SELL_BEST ? 'whichever pays most of Divine, Chaos or Exalted' : s && CUR[s] ? name(s) : ''; }
  function ownRatio(have, want) { return state.overrides.filter(function (o) { return o.have === have && o.want === want; })[0] || null; }

  /** "1 Chaos Orb for 2.87 Armourer's Scrap", or "1 Armourer's Scrap for 1.98 Exalted Orb": whichever side is 1. */
  function ratioText(have, want, perUnit) {
    return perUnit >= 1 ? '1 ' + esc(name(have)) + ' for <b class="num">' + fmtNum(perUnit) + '</b> ' + esc(name(want))
                        : '1 ' + esc(name(want)) + ' for <b class="num">' + fmtNum(1 / perUnit) + '</b> ' + esc(name(have));
  }

  /** How each part was sold: "trade 144 Armourer's Scrap for 2 Divine Orb (fee 1,600 gold), then the other 56 ..." */
  function salesText(pt) {
    return pt.sales.map(function (s) { return routeText(s.c.steps); }).join('; then ') +
      (pt.kept >= 0.05 ? '; ' + plainNum(pt.kept) + ' ' + esc(name(pt.id)) + ' left over, kept and counted at market value' : '');
  }

  /**
   * Per part: what selling it for each currency pays, best first, on the whole batch. Each row has a box for
   * the ratio you see in the game; it's saved as one of your own ratios (Settings) and the planner uses it too.
   */
  function sellCompareHtml(r, mk) {
    return r.parts.filter(function (pt) { return pt.options.length; }).map(function (pt) {
      var units = pt.amount * r.items, best = pt.sales[0] ? pt.sales[0].to : null, nm = esc(name(pt.id));
      var rows = pt.options.map(function (o) {
        var own = ownRatio(pt.id, o.to), mkt = mk.base.pairs[pt.id + '>' + o.to];
        var rate = mkt > 0 ? mkt : o.perUnit || (o.need ? 1 / o.need : 0);
        var flip = rate >= 1;            // reads as "1 scrap = 2 Exalted" rather than "1 Exalted = 0.5 scrap"
        var shown = own ? (flip ? 1 / own.ratio : own.ratio) : '';
        var ph = rate > 0 ? plainNum(flip ? rate : 1 / rate) : '';
        var box = '<label class="sv-own">1 ' + esc(name(flip ? pt.id : o.to)) + ' = <input type="number" min="0" step="any" inputmode="decimal"' +
          ' data-ovhave="' + esc(pt.id) + '" data-ovwant="' + esc(o.to) + '" data-ovflip="' + (flip ? 1 : 0) + '"' +
          ' value="' + (shown ? esc(plainNum(shown)) : '') + '" placeholder="' + esc(ph) + '"> ' + esc(name(flip ? o.to : pt.id)) + '</label>';
        // One trade: the market's ratio (or yours). Through another currency: what the whole batch works out at.
        var q = o.c && o.c.steps.length === 1 ? mk.m.quote(pt.id, o.to) : null;
        var how = o.c ? ratioText(pt.id, o.to, q ? q.rate : o.perUnit) + (o.c.steps.length > 1 ? ' <span class="muted">(through ' +
            o.c.steps.slice(0, -1).map(function (st) { return esc(name(st.to)); }).join(', ') + ')</span>' : '') +
            (own ? ' <span class="muted">· your ratio</span>' : '') +
            // Whole units can shift it: 1 Artificer's Orb still gets only 1 Exalted at 1.21.
            (q && Math.abs(o.perUnit / q.rate - 1) > 0.03 ? '<span class="sv-sub">In whole units: ' + fmtInt(o.c.used) + ' for ' + fmtInt(o.c.got) + '</span>' : '')
          : '<span class="muted">Too few for one whole ' + esc(name(o.to)) + (o.need ? ': about ' + fmtNum(o.need) + ' make one' : '') + '</span>';
        return '<tr' + (o.to === best ? ' class="sv-best"' : '') + '><th scope="row">' + icon(o.to, 'cur-ico') + esc(name(o.to)) +
          (o.to === best ? ' <span class="tag">Best</span>' : '') + '</th>' +
          '<td data-label="Ratio">' + how + '</td>' +
          '<td data-label="Each brings, after the gold fee" class="n">' + (o.rate !== null ? '<b class="num">' + fmtNum(o.rate) + '</b> Exalted' : '–') + '</td>' +
          '<td data-label="Gold fee each" class="n">' + (o.c ? '<span class="num">' + fmtInt(o.c.gold / o.c.used) + '</span>' : '–') + '</td>' +
          '<td data-label="Your ratio">' + box + '</td></tr>';
      }).join('');
      return '<div class="table-wrap"><table class="sv-table sv-sell"><caption>Selling ' + plainNum(units) + ' ' + nm +
        (r.items > 1 ? ' (from ' + fmtInt(r.items) + ' items)' : '') + '</caption><thead><tr><th scope="col">Sell for</th><th scope="col">Ratio</th>' +
        '<th scope="col" class="n">Each ' + nm + ' brings, after the gold fee</th><th scope="col" class="n">Gold fee each</th>' +
        '<th scope="col">The ratio you see in the game</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    }).join('') + (r.parts.some(function (pt) { return pt.options.length; }) ?
      '<p class="hint">Ratios come from the last hours of trading, a little below the average. See a better one in the game, like 1 Chaos Orb for 2.6 Armourer’s Scrap? ' +
      'Type it in. It’s saved with your own ratios in Settings, and the route planner uses it too. Clear the box to go back to the market’s ratio.</p>' : '');
  }

  /**
   * One kind of item, as what it gives: { what, gives (text), parts: [{ id, amount }] }. Quality kinds use the
   * quality setting, and the "together" kinds the sockets setting too.
   */
  function salvageKind(g, k) {
    if (!g.quality) return { what: k.what, gives: k.gives, parts: [{ id: k.id, amount: k.amount }] };
    var q = Math.max(0, Math.min(30, int(state.salvage.quality))), n = Math.floor(q / 5);
    var kind = { what: k.what + ' with ' + q + '% quality', gives: n + ' ' + name(k.id), parts: n ? [{ id: k.id, amount: n }] : [] };
    if (g.sockets) {
      var so = Math.max(0, Math.min(6, int(state.salvage.sockets)));
      kind.what += ' and ' + so + ' socket' + (so === 1 ? '' : 's');
      kind.gives += ' and ' + so + ' Artificer’s Shard' + (so === 1 ? '' : 's') + ' (' + plainNum(so / 10) + ' Artificer’s Orb)';
      if (so) kind.parts.push({ id: ARTIFICER, amount: so / 10 });
    }
    return kind;
  }

  function priceText(p) {
    var cur = icon(p.id, 'cur-ico') + esc(name(p.id));
    return p.perItems === 1 ? 'about <b class="num">' + fmtInt(p.units) + '</b> ' + cur
                            : '<b class="num">1</b> ' + cur + ' for every <b class="num">' + fmtInt(p.perItems) + '</b> items';
  }

  function renderSalvageQuick(mk, goldPerEx) {
    var out = $('svQuick'), sv = state.salvage;
    if (!out) return;
    var items = int(sv.items) || 1, quote = sv.quote && mk.m.value(sv.quote) > 0 ? sv.quote : QUOTE_IN;
    var rows = '', idx = 0;
    SALVAGE_GROUPS.forEach(function (g) {
      rows += '<tr class="sv-group"><th colspan="4" scope="colgroup">' + esc(g.title) + ' <span class="muted">(' + esc(g.note) + ')</span></th></tr>';
      g.kinds.forEach(function (k0) {
        var k = salvageKind(g, k0), i = idx++, one = k.parts.length === 1 ? k.parts[0] : null;
        var head = '<th scope="row">' + esc(k.what) + '<span class="sv-sub">Gives ' + esc(k.gives) +
                   (one && one.amount < 1 ? ' = ' + plainNum(one.amount) + ' ' + esc(name(one.id)) : '');
        if (!k.parts.length) {
          rows += '<tr>' + head + '</span></th><td colspan="3" class="muted">Gives nothing below 5% quality.</td></tr>';
          return;
        }
        var q = SV.quick({ P: PL, market: mk.m, gives: k.parts, items: items, goldPerEx: goldPerEx,
                           sellTo: sellTargets(), maxSteps: state.maxSteps, quoteIn: quote });
        if (!q) {
          rows += '<tr>' + head + '</span></th><td colspan="3" class="muted">' + esc(name(k.parts[0].id)) + ' has no recent trades to price it.</td></tr>';
          return;
        }
        head += '; worth <b class="num">' + fmtNum(q.r.netPerItem) + '</b> Exalted to you</span>' +
                '<button class="link sv-use" type="button" data-svuse="' + i + '">Work it out below</button></th>';
        if (!q.price) {
          rows += '<tr>' + head + '<td colspan="3" class="muted">Not worth paying anything: selling it costs more than it brings.</td></tr>';
          return;
        }
        var gold = (q.goldUnder >= 1 ? 'under <b class="num">' + fmtInt(q.goldUnder) + '</b>' : '<span class="muted">no room for one</span>') +
          (q.lower ? '<span class="sv-sub">or under ' + fmtInt(q.lower.goldUnder) + ' at ' + fmtInt(q.lower.units) + ' ' + esc(name(q.lower.id)) + '</span>' : '');
        rows += '<tr>' + head + '<td data-label="Most to pay">' + priceText(q.price) + '</td><td data-label="Gold fee">' + gold +
                '</td><td data-label="Gold only">under <b class="num">' + fmtInt(q.goldOnly) + '</b></td></tr>';
      });
    });
    var how = sellTargets() ? 'you sell what you get for ' + esc(sellLabel()) + ', ' + fmtInt(items) + ' items at a time,' : 'you keep what you get (counted at market value),';
    out.innerHTML = '<div class="table-wrap"><table class="sv-table sv-quick"><thead><tr><th scope="col">Item</th>' +
      '<th scope="col">Worth it if it costs at most</th><th scope="col">…plus a gold fee under</th><th scope="col">Or, paying only gold, under</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>' +
      '<p class="hint">This assumes ' + how + ' and counts gold at ' + fmtInt(goldPerEx) + ' gold per Exalted' +
      (int(sv.goldPerEx) ? ' (your setting below).' : ', which is what gold buys through vendor Scrolls of Wisdom right now. Change these below.') + '</p>' +
      '<p class="hint">Where this comes from: the shards, and 10 of them making an orb, are from the game files. What each item gives is from the community wiki, written before 1.0. Salvage or disenchant one item and check what you get before you buy many.</p>';
  }

  /**
   * Total cost against total gain for the whole batch. Left: what you pay (the price, the items' gold fee, the
   * exchange fees to sell). Right: what you end up with (what each sale brings, plus anything kept). Gold is
   * counted in Exalted at `goldPerEx`; kept items at market value. Then the difference, which equals the
   * verdict's profit for all of them.
   */
  function totalsHtml(r, mk, price, goldPerEx) {
    var n = r.items, gpe = goldPerEx > 0 ? goldPerEx : 0;
    var exOf = function (g) { return gpe ? g / gpe : 0; };
    var muted = function (t) { return ' <span class="muted">' + t + '</span>'; };
    var pay = [], get = [];
    if (price && price.amount > 0) {
      pay.push({ icon: price.id, ex: price.amount * mk.m.value(price.id) * n,
                 what: plainNum(price.amount * n) + ' ' + esc(name(price.id)) + (n > 1 ? muted('(' + fmtInt(n) + ' × ' + plainNum(price.amount) + ')') : '') });
    }
    var itemGold = r.goldPerItem * n, sellGold = r.sellGoldPerItem * n;
    if (itemGold) pay.push({ ex: exOf(itemGold), what: fmtInt(itemGold) + ' gold' + muted(n > 1 ? '(' + fmtInt(n) + ' × ' + fmtInt(r.goldPerItem) + ' fee)' : '(the fee)') });
    if (sellGold) pay.push({ ex: exOf(sellGold), what: fmtInt(sellGold) + ' gold' + muted('(exchange fees to sell)') });
    r.parts.forEach(function (pt) {
      pt.sales.forEach(function (sl) {
        get.push({ icon: sl.to, ex: sl.c.got * mk.m.value(sl.to),
                   what: fmtInt(sl.c.got) + ' ' + esc(name(sl.to)) + muted('(for ' + fmtInt(sl.c.used) + ' ' + esc(name(pt.id)) + ')') });
      });
      if (pt.kept >= 0.005) {
        // Part of an Artificer's Orb is shards in your stash: 0.2 orb = 2 shards.
        var shards = pt.id === ARTIFICER && Math.abs(pt.kept - Math.round(pt.kept)) > 0.005;
        get.push({ icon: pt.id, ex: pt.kept * pt.v,
                   what: (shards ? fmtInt(Math.round(pt.kept * 10)) + ' Artificer’s Shards' : plainNum(pt.kept) + ' ' + esc(name(pt.id))) +
                         muted(pt.sales.length ? '(left over, kept)' : '(kept)') });
      }
    });
    var sum = function (list) { return list.reduce(function (a, x) { return a + x.ex; }, 0); };
    var cost = sum(pay), gain = sum(get), net = gain - cost, top = Math.max(cost, gain) || 1;
    var col = function (cls, title, list, total) {
      return '<div class="tot-col ' + cls + '"><div class="tot-h">' + title + muted('for ' + fmtInt(n) + ' item' + (n === 1 ? '' : 's')) + '</div>' +
        '<div class="tot-big"><span class="num">' + fmtNum(total) + '</span> <span class="u">Exalted</span></div>' +
        '<div class="tot-bar" aria-hidden="true"><span style="width:' + Math.max(1, Math.round(total / top * 100)) + '%"></span></div>' +
        '<ul class="tot-list">' + list.map(function (x) {
          return '<li><span class="w">' + (x.icon ? icon(x.icon, 'cur-ico') : '<span class="gold-dot" aria-hidden="true"></span>') + x.what + '</span>' +
                 '<span class="x num">' + fmtNum(x.ex) + '</span></li>';
        }).join('') + '</ul></div>';
    };
    var also = [CHAOS, DIV].filter(function (id) { return mk.m.value(id) > 0 && Math.abs(net) / mk.m.value(id) >= 0.01; })
      .map(function (id) { return plainNum(+(Math.abs(net) / mk.m.value(id)).toPrecision(2)) + ' ' + esc(name(id)); });
    var gold = itemGold + sellGold;
    return '<div class="tot">' +
      '<div class="tot-cols">' + col('tot-pay', 'You pay', pay, cost) + col('tot-get', 'You get back', get, gain) + '</div>' +
      '<div class="tot-net ' + (net >= 0 ? 'yes' : 'no') + '"><b class="num">' + (net >= 0 ? '+' : '−') + fmtNum(Math.abs(net)) + '</b> Exalted ' +
        (net >= 0 ? 'profit' : 'loss') + (also.length ? muted('(about ' + also.join(' or ') + ')') : '') +
        (cost > 0 ? '<span class="tot-x">You get back <b class="num">' + (gain / cost).toFixed(2) + '</b> times what you pay.</span>' : '') + '</div>' +
      '<p class="hint">Numbers on the right are in Exalted. ' + (gold && gpe ? 'Gold (' + fmtInt(gold) + ' in all) is counted at ' + fmtInt(gpe) +
        ' gold per Exalted, what it buys through Scrolls of Wisdom. ' : '') + 'Anything kept is counted at market value.</p></div>';
  }

  /* "Check one item": item type, quality step and sockets as buttons, then its price and gold fee. */
  var IC_QUALITY = { armour: C_ + 'CurrencyArmourQuality', weapon: C_ + 'CurrencyWeaponQuality', caster: C_ + 'CurrencyMagicQuality' };
  var IC_TYPE = { armour: 'armour', weapon: 'martial weapon', caster: 'wand, staff or sceptre' };

  /*
   * "Find these on the trade site": a link that opens the official trade site with this search filled in
   * (its own ?q= parameter, the way Exiled Exchange 2 builds links). The page never contacts the trade site
   * itself: you click, your browser runs the search under your login, and you buy by hand. Filter names are
   * from GGG's filter list as copied into the Sidekick tool for 1.0 (December 2026).
   */
  // Trade site categories. Martial weapons span three of them, so they get a link each. 'armour' is every
  // armour slot (shields, bucklers, foci and quivers too).
  var TRADE_CAT = {
    armour: [{ option: 'armour', label: 'Armour (any slot)' }],
    weapon: [{ option: 'weapon.onemelee', label: 'One-handed melee' }, { option: 'weapon.twomelee', label: 'Two-handed melee' },
             { option: 'weapon.ranged', label: 'Bows and crossbows' }],
    caster: [{ option: 'weapon.caster', label: 'Wands, staves and sceptres' }]
  };
  var TRADE_FEE_DEFAULT = 2000;          // gold fee cap when you haven't entered one

  function tradeHtml(mk, goldPerEx) {
    var ic = state.itemCheck, box = $('icTrade');
    if (!box) return;
    var scraps = Math.max(0, Math.min(6, int(ic.q))), so = Math.max(0, Math.min(6, int(ic.sockets)));
    var qid = IC_QUALITY[ic.type] || IC_QUALITY.armour, gives = [];
    if (scraps) gives.push({ id: qid, amount: scraps });
    if (so) gives.push({ id: ARTIFICER, amount: so / 10 });
    var cats = TRADE_CAT[ic.type];
    if (!gives.length || !cats) { box.innerHTML = ''; return; }
    var fee = int(ic.gold) || TRADE_FEE_DEFAULT, n = Math.max(1, int(ic.items) || 1);
    var r = SV.breakEven({ P: PL, market: mk.m, gives: gives, items: n, goldPerItem: fee, goldPerEx: goldPerEx,
                           sellTo: sellTargets(), maxSteps: state.maxSteps, pay: [] });
    if (!r || !(r.netPerItem >= 0.1)) {
      box.innerHTML = r ? '<div class="ic-trade"><h4>Find these on the trade site</h4><p class="muted">Not worth buying with a gold fee of ' + fmtInt(fee) +
        ', so there’s nothing to search for. Try a lower gold fee, more quality or more sockets.</p></div>' : '';
      return;
    }
    var max = Math.floor(r.netPerItem * 10) / 10;      // Exalted Orb equivalent, rounded down
    var link = function (cat) {
      // Price with no currency option = "Exalted Orb Equivalent". status 'securable' = instant buyout only.
      var tf = { category: { option: cat.option } };
      if (scraps) tf.quality = { min: scraps * 5 };
      var filters = { type_filters: { filters: tf }, trade_filters: { filters: { price: { max: max }, fee: { max: fee } } } };
      if (so) filters.equipment_filters = { filters: { total_augment_sockets: { min: so } } };
      var q = { query: { status: { option: 'securable' }, stats: [{ type: 'and', filters: [] }], filters: filters }, sort: { price: 'asc' } };
      return '<a class="btn-s trade-go" href="' + esc('https://www.pathofexile.com/trade2/search/poe2/' + encodeURIComponent(currentLeague()) +
        '?q=' + encodeURIComponent(JSON.stringify(q))) + '" target="_blank" rel="noopener noreferrer">' + esc(cat.label) + ' ↗</a>';
    };
    var what = (scraps ? scraps * 5 + '%+ quality' : '') + (so ? (scraps ? ' and ' : '') + so + '+ socket' + (so === 1 ? '' : 's') : '');
    box.innerHTML = '<div class="ic-trade"><h4>Find these on the trade site</h4><div class="trade-links">' + cats.map(link).join('') + '</div>' +
      '<p>Searches for ' + esc(what) + ', instant buyout, priced up to <b class="num">' + fmtNum(max) + '</b> Exalted (or the same worth in other currency) ' +
      'with a gold fee up to <b class="num">' + fmtInt(fee) + '</b>' + (int(ic.gold) ? '' : ' (enter a gold fee above to change this)') +
      ', cheapest first. Anything it finds is worth buying; the cheapest are the bargains.</p>' +
      '<p class="hint">It opens the official trade site in your browser with this search filled in; this page never contacts the site itself. ' +
      'Press <b>Live Search</b> there and keep the tab open to see new listings as they appear. Check each item before you buy: ' +
      'the search can’t tell sockets from runes already in them.</p></div>';
  }

  function renderItemCheckInputs() {
    var ic = state.itemCheck;
    [['icType', ic.type], ['icQ', String(ic.q)], ['icS', String(ic.sockets)]].forEach(function (p) {
      document.querySelectorAll('input[name="' + p[0] + '"]').forEach(function (el) { el.checked = el.value === p[1]; });
    });
    $('icPriceId').innerHTML = itemOptions(PRICED_IN, ic.priceId);
    $('icPrice').value = ic.price;
    $('icGold').value = ic.gold;
    $('icItems').value = ic.items;
  }

  function renderItemCheck(mk, goldPerEx) {
    var out = $('icOut'), ic = state.itemCheck, sv = state.salvage;
    if (!out) return;
    var scraps = Math.max(0, Math.min(6, int(ic.q))), so = Math.max(0, Math.min(6, int(ic.sockets)));
    var qid = IC_QUALITY[ic.type] || IC_QUALITY.armour, gives = [];
    if (scraps) gives.push({ id: qid, amount: scraps });
    if (so) gives.push({ id: ARTIFICER, amount: so / 10 });
    var what = [];
    if (scraps) what.push(scraps + ' ' + name(qid));
    if (so) what.push(so + ' Artificer’s Shard' + (so === 1 ? '' : 's'));
    if (!gives.length) { out.innerHTML = '<div class="empty">Under 5% quality and no sockets: it gives nothing at the Salvage Bench.</div>'; return; }
    var n = Math.max(1, int(ic.items) || 1), gold = int(ic.gold);
    var price = ic.price !== '' && parseFloat(ic.price) >= 0 && mk.m.value(ic.priceId) > 0 ? { amount: parseFloat(ic.price), id: ic.priceId } : null;
    var r = SV.breakEven({ P: PL, market: mk.m, gives: gives, items: n, goldPerItem: gold, goldPerEx: goldPerEx,
                           sellTo: sellTargets(), maxSteps: state.maxSteps, pay: [ic.priceId], price: price });
    if (!r) { out.innerHTML = '<div class="empty">No recent trades to price what it gives.</div>'; return; }
    var cur = esc(name(ic.priceId));
    var most = r.pay[0] && r.pay[0].maxPerItem > 0 ? r.pay[0].maxPerItem : 0;
    var mostText = most >= 1 ? 'about <b class="num">' + fmtNum(most) + '</b> ' + cur :
                   most > 0 ? 'about 1 ' + cur + ' for every <b class="num">' + fmtInt(Math.ceil(1 / most)) + '</b> items' : 'nothing';
    var head;
    if (r.check) {
      var p = r.check.profitPerItem;
      head = '<div class="sv-verdict ' + (r.check.worth ? 'yes' : 'no') + '"><b>' + (r.check.worth ? 'Worth it.' : 'Not worth it.') + '</b> ' +
        (r.check.worth ? 'You make about ' : 'You lose about ') + '<b class="num">' + fmtNum(Math.abs(p)) + '</b> Exalted' +
        (n > 1 ? ' per item, <b class="num">' + fmtNum(Math.abs(r.check.total)) + '</b> Exalted for all ' + fmtInt(n) : '') + '.</div>';
    } else if (r.netPerItem <= 0) {
      head = '<div class="sv-verdict no"><b>Not worth it at any price.</b> The gold fee alone costs more than it salvages into.</div>';
    } else {
      head = '<div class="sv-verdict"><b>Worth it if it costs ' + mostText + ' or less</b>' + (gold ? ', with this gold fee.' : ', with no gold fee.') + ' Enter its price to check.</div>';
    }
    var lines = '<li>It salvages into ' + esc(what.join(' and ')) + ': worth <b class="num">' + fmtNum(r.valuePerItem) + '</b> Exalted at market' +
      (r.sell ? ', <b class="num">' + fmtNum(r.getPerItem) + '</b> after selling it' + (n > 1 ? ' (all ' + fmtInt(n) + ' together)' : '') +
        ', with <b class="num">' + fmtInt(r.sellGoldPerItem) + '</b> gold per item in exchange fees' : '') + '.</li>';
    var totals = price || gold ? totalsHtml(r, mk, price, goldPerEx) : '';
    if (!totals) r.parts.forEach(function (pt) {
      if (pt.sales.length) lines += '<li>' + esc(name(pt.id)) + ': ' + salesText(pt) + '.</li>';
    });
    if (r.check) lines += '<li>Worth paying up to ' + mostText + (gold ? ' with this gold fee' : '') + '.</li>';
    out.innerHTML = head + totals + '<ul class="sv-parts">' + lines + '</ul>' + sellCompareHtml(r, mk) +
      '<p class="hint">' + (sellTargets() ? 'Counts selling what you get for ' + esc(sellLabel()) + (n > 1 ? ', all ' + fmtInt(n) + ' items together' : '') +
        '. Shards only sell 10 at a time, and odd ones that would sell at a much worse ratio are kept: both are counted at market value' :
        'Counts keeping what you get, at market value') + '. Change this under “Work out one item in detail” below. What each item gives is from the community wiki (1 per 5% quality, 1 shard per socket).</p>';
  }

  function renderSalvageInputs() {
    renderItemCheckInputs();
    var sv = state.salvage;
    var opts = function (ids, sel) {
      return ids.map(function (id) { return '<option value="' + esc(id) + '"' + (id === sel ? ' selected' : '') + '>' + esc(name(id)) + '</option>'; }).join('');
    };
    $('svGives').innerHTML = itemOptions(null, sv.id);
    $('svGives2').innerHTML = itemOptions(null, sv.id2);
    $('svAmount2').value = sv.amount2;
    $('svS').value = sv.sockets;
    $('svPriceId').innerHTML = itemOptions(PRICED_IN, sv.priceId);
    $('svSell').innerHTML = '<option value="' + SELL_BEST + '">Sell it for whichever pays most: Divine, Chaos or Exalted</option>' +
      MONEY.map(function (id) { return '<option value="' + esc(id) + '">Sell it all for ' + esc(name(id)) + '</option>'; }).join('') +
      '<option value="">Keep it (count it at market value)</option>';
    $('svSell').value = sv.sellTo === SELL_BEST || (sv.sellTo && CUR[sv.sellTo]) ? sv.sellTo : '';
    $('svAmount').value = sv.amount;
    $('svGold').value = sv.gold;
    $('svItems').value = sv.items;
    $('svPrice').value = sv.price;
    $('svGoldPerEx').value = sv.goldPerEx;
    $('svQ').value = sv.quality;
    $('svQuote').innerHTML = '<option value="">The most familiar currency that fits</option>' +
      QUOTE_IN.map(function (id) { return '<option value="' + esc(id) + '"' + (id === sv.quote ? ' selected' : '') + '>' + esc(name(id)) + '</option>'; }).join('');
    if (!sv.quote) $('svQuote').value = '';
  }

  function renderSalvage() {
    var out = $('svOut');
    if (!out || !SV) return;
    if (!prices) {
      out.innerHTML = '<div class="empty">Load prices to use this.</div>';
      $('svQuick').innerHTML = '<div class="empty">Load prices to see these.</div>';
      $('icOut').innerHTML = '<div class="empty">Load prices to use this.</div>';
      return;
    }
    var mk = market(), sv = state.salvage;
    var auto = goldPerExViaVendor();
    var goldPerEx = int(sv.goldPerEx) || auto;
    $('svGoldPerEx').placeholder = auto ? fmtInt(auto) : 'gold per Exalted';
    renderSalvageQuick(mk, goldPerEx);
    renderItemCheck(mk, goldPerEx);
    tradeHtml(mk, goldPerEx);
    $('svGoldHint').innerHTML = auto ? 'Leave empty to use what gold buys through vendor Scrolls of Wisdom right now: about ' + fmtInt(auto) +
      ' gold per Exalted. Gold spent here is gold you can’t spend on Scrolls of Wisdom.' : 'No vendor route found to price gold; enter your own.';
    var price = sv.price !== '' && parseFloat(sv.price) >= 0 ? { amount: parseFloat(sv.price), id: sv.priceId } : null;
    var gives = [{ id: sv.id, amount: parseFloat(sv.amount) }];
    if (parseFloat(sv.amount2) > 0) gives.push({ id: sv.id2, amount: parseFloat(sv.amount2) });
    var r = SV.breakEven({ P: PL, market: mk.m, gives: gives, items: int(sv.items) || 1,
                           goldPerItem: int(sv.gold), goldPerEx: goldPerEx, sellTo: sellTargets(), maxSteps: state.maxSteps,
                           pay: PRICED_IN, price: price });
    if (!r) {
      var priced = gives.filter(function (g) { return g.amount > 0; });
      out.innerHTML = '<div class="empty">' + (priced.length ? priced.map(function (g) { return esc(name(g.id)); }).join(' and ') +
        ' had no recent trades to price.' : 'Enter what one item salvages into.') + '</div>';
      return;
    }
    var n = r.items, items = fmtInt(n) + ' item' + (n === 1 ? '' : 's');
    var plain = plainNum;
    // The verdict first.
    var head;
    if (r.check) {
      head = '<div class="sv-verdict ' + (r.check.worth ? 'yes' : 'no') + '"><b>' + (r.check.worth ? 'Worth it.' : 'Not worth it.') + '</b> ' +
        (r.check.worth ? 'You make about ' : 'You lose about ') + '<b class="num">' + fmtNum(Math.abs(r.check.profitPerItem)) + '</b> Exalted per item' +
        ' (' + fmtNum(Math.abs(r.check.total)) + ' Exalted for ' + items + ') at ' + plain(price.amount) + ' ' + esc(name(price.id)) + ' per item' +
        (r.goldPerItem ? ' plus ' + fmtInt(r.goldPerItem) + ' gold' : '') + '.</div>';
    } else if (r.netPerItem <= 0) {
      head = '<div class="sv-verdict no"><b>Not worth it at any price.</b> The gold alone costs more than the salvage is worth.</div>';
    } else {
      head = '<div class="sv-verdict"><b>Each item is worth about <span class="num">' + fmtNum(r.netPerItem) + '</span> Exalted to you.</b> ' +
        'Pay less than that and it’s worth it. The table below turns that into each currency.</div>';
    }
    // How the value per item adds up.
    var parts = '<li>Salvage: ' + r.parts.map(function (pt) { return plain(pt.amount) + ' ' + esc(name(pt.id)); }).join(' + ') +
      ' = <b class="num">' + fmtNum(r.valuePerItem) + '</b> Exalted at market value' +
      (r.unpriced.length ? ' (' + r.unpriced.map(function (id) { return esc(name(id)); }).join(', ') + ' left out: no recent trades)' : '') + '</li>';
    var targets = sellTargets();
    r.parts.forEach(function (pt) {
      if (pt.sales.length) {
        parts += '<li>Selling the ' + esc(name(pt.id)) + ' (all ' + items + ' together): ' + salesText(pt) +
          '. That’s <b class="num">' + fmtNum(pt.getPerItem) + '</b> Exalted per item, and <b class="num">' + fmtInt(pt.goldPerItem) + '</b> gold per item in fees</li>';
      } else if (targets && [].concat(targets).indexOf(pt.id) >= 0) {
        parts += '<li>' + esc(name(pt.id)) + ' is already money: kept as it is</li>';
      } else if (targets) {
        parts += '<li>Too little ' + esc(name(pt.id)) + ' to make one whole trade for ' + esc(sellLabel()) + ': counted at market value instead</li>';
      }
    });
    if (r.parts.length > 1 && r.sell) parts += '<li>Together: <b class="num">' + fmtNum(r.getPerItem) + '</b> Exalted per item, <b class="num">' +
      fmtInt(r.sellGoldPerItem) + '</b> gold per item in selling fees</li>';
    if (r.goldPerItem || r.sellGoldPerItem) {
      parts += '<li>Gold: ' + (r.goldPerItem && r.sellGoldPerItem ? fmtInt(r.goldPerItem) + ' for the item + ' + fmtInt(r.sellGoldPerItem) + ' in selling fees = ' : '') +
        fmtInt(r.goldPerItem + r.sellGoldPerItem) + ' per item, worth <b class="num">' + fmtNum(r.goldCostEx) + '</b> Exalted at ' +
        fmtInt(goldPerEx) + ' gold per Exalted</li>';
    }
    // Gold only, compared with Scrolls of Wisdom.
    var gold = '';
    if (auto || int(sv.goldPerEx)) {
      var totalGold = r.goldPerItem * n, viaWisdom = totalGold / goldPerEx, here = r.getPerItem * n - r.sellGoldPerItem * n / goldPerEx;
      var paysCurrency = r.check && price && price.amount > 0;
      gold = '<p class="sv-gold">Paying with gold only, an item is worth it up to <b class="num">' + fmtInt(r.maxGold) + '</b> gold. ' +
        (paysCurrency ? 'With the ' + plain(price.amount) + ' ' + esc(name(price.id)) + ' you also pay, the verdict above already counts your gold.' :
         r.goldPerItem ? (r.goldWorthIt ? 'Your ' + fmtInt(r.goldPerItem) + ' gold per item is under that: ' : 'Your ' + fmtInt(r.goldPerItem) + ' gold per item is more than that: ') +
          fmtInt(totalGold) + ' gold here gets you about <b class="num">' + fmtNum(here) + '</b> Exalted; the same gold through Scrolls of Wisdom gets about <b class="num">' +
          fmtNum(viaWisdom) + '</b> Exalted.' : 'Enter the gold cost per item to compare it with Scrolls of Wisdom.') + '</p>';
    }
    // Break-even price in each currency.
    var rows = r.pay.map(function (p) {
      var most = p.maxPerItem <= 0 ? '<span class="muted">not worth it at any price</span>' :
        p.maxPerItem >= 1 ? 'up to <b class="num">' + fmtNum(p.maxPerItem) + '</b> per item' :
        'less than 1 per item: at least <b class="num">' + fmtInt(Math.ceil(p.itemsPerUnit)) + '</b> items for 1';
      return '<tr><td>' + icon(p.id, 'cur-ico') + esc(name(p.id)) + '</td><td>' + most + '</td></tr>';
    }).join('');
    out.innerHTML = head + (price || r.goldPerItem ? totalsHtml(r, mk, price, goldPerEx) : '') +
      '<ul class="sv-parts">' + parts + '</ul>' + sellCompareHtml(r, mk) + gold +
      '<h3 class="ol-h">Most worth paying per item</h3>' +
      '<div class="table-wrap"><table class="sv-table"><thead><tr><th>Priced in</th><th>Worth it if you pay</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<p class="hint">These already take off the item’s gold cost' + (r.sell ? ' and the cost of selling what you salvage' : '') +
      '. They don’t count your time: salvaging and selling ' + items + ' takes a few minutes.</p>';
  }

  /* ---------- settings ---------- */

  function renderSettings() {
    $('cost').value = state.cost;
    $('minPerHour').value = state.minPerHour;
    $('capHours').value = state.capHours;
    var vopts = ORDER.filter(function (id) { return CUR[id].home === 'currency'; })
      .map(function (id) { return '<option value="' + esc(id) + '">' + esc(name(id)) + '</option>'; }).join('');
    if (!$('vdItem').options.length) { $('vdItem').innerHTML = vopts; $('vdItem').value = WISDOM; }
    $('vdList').innerHTML = Object.keys(state.vendor).map(function (id) {
      return '<li>' + icon(id, 'cur-ico') + esc(name(id)) + ': <span class="num">' + fmtInt(state.vendor[id]) + '</span> gold each' +
             ' <button class="link" type="button" data-vddel="' + esc(id) + '">remove</button></li>';
    }).join('') || '<li class="muted">None. Routes won’t buy from vendors.</li>';
    $('hubList').innerHTML = [EX, DIV, CHAOS].concat(ORDER.filter(function (id) { return [EX, DIV, CHAOS].indexOf(id) < 0 && CUR[id].home === 'currency' && CUR[id].fee >= 1000; }))
      .map(function (id) {
        return '<label><input type="checkbox" data-hub="' + esc(id) + '"' + (state.hubs.indexOf(id) >= 0 ? ' checked' : '') + '> ' + esc(name(id)) + '</label>';
      }).join('');
    var opts = itemOptions(null, null);
    if (!$('ovWant').options.length) { $('ovWant').innerHTML = opts; $('ovHave').innerHTML = opts; $('ovWant').value = DIV; $('ovHave').value = EX; }
    $('ovList').innerHTML = state.overrides.map(function (o, i) {
      // Stored as "1 want = R have"; shown the other way round when that reads better (1 scrap = 2 Exalted).
      return '<li>' + (o.ratio >= 1 ? '1 ' + esc(name(o.want)) + ' = <span class="num">' + fmtNum(o.ratio) + '</span> ' + esc(name(o.have))
                                    : '1 ' + esc(name(o.have)) + ' = <span class="num">' + fmtNum(1 / o.ratio) + '</span> ' + esc(name(o.want))) +
             ' <span class="muted">(you give ' + esc(name(o.have)) + ')</span>' +
             ' <button class="link" type="button" data-ovdel="' + i + '">remove</button></li>';
    }).join('') || '<li class="muted">None yet.</li>';
  }

  /* ---------- reading screenshots of stash tabs ---------- */

  var RD = window.PoeTabReader;
  var DIGITS_KEY = 'poe2-exchange-planner/digits';
  // Fit a screenshot by the slots the game always draws (a few hide while empty).
  var FIT_LAYOUTS = LAYOUTS.map(function (L) { return { id: L.id, slots: L.slots.filter(function (sl) { return !sl.hide; }) }; });
  var lastRead = { glyphs: {}, values: {} };   // digit shapes and values read, to learn from your fixes
  var check = {};          // slots the reader wasn't sure about

  function learnedDigits() { try { return JSON.parse(localStorage.getItem(DIGITS_KEY)) || {}; } catch (e) { return {}; } }
  function digitShapes() {
    var all = {}, mine = learnedDigits();
    [DATA.digits || {}, mine].forEach(function (src) {
      Object.keys(src).forEach(function (d) { all[d] = (all[d] || []).concat(src[d]); });
    });
    return all;
  }

  function shotStatus(text, warn) {
    var el = $('shotStatus');
    el.textContent = text;
    el.classList.toggle('warn', !!warn);
  }

  /** Pixels of a picture file or pasted image (kept in memory only, never saved). */
  function pixelsOf(blob) {
    return createImageBitmap(blob).then(function (bmp) {
      var cv = document.createElement('canvas');
      cv.width = bmp.width; cv.height = bmp.height;
      var cx = cv.getContext('2d', { willReadFrequently: true });
      cx.drawImage(bmp, 0, 0);
      return cx.getImageData(0, 0, bmp.width, bmp.height);
    });
  }

  /** Screenshots waiting to be read, one at a time so the page stays responsive. */
  var shotQueue = [], shotBusy = false, shotDone = [], previewFlagged = false;
  function readShots(files) {
    var imgs = [].filter.call(files || [], function (f) { return f && /^image\//.test(f.type); });
    if (!RD || !imgs.length) return;
    if (!shotBusy) { shotDone = []; previewFlagged = false; }
    shotQueue = shotQueue.concat(imgs);
    if (!shotBusy) nextShot();
  }

  function nextShot() {
    var f = shotQueue.shift();
    if (!f) { shotBusy = false; shotSummary(); return; }
    shotBusy = true;
    var k = shotDone.length + 1, n = k + shotQueue.length;
    shotStatus('Reading screenshot' + (n > 1 ? ' ' + k + ' of ' + n : '') + '…');
    pixelsOf(f).then(function (img) {
      setTimeout(function () {
        try { shotDone.push(readOne(img)); } catch (e) { shotDone.push({ error: true }); }
        nextShot();
      }, 30);
    }).catch(function () { shotDone.push({ error: true }); nextShot(); });
  }

  /**
   * Read one screenshot: work out which tab it shows, then fill in that tab's amounts only. The other
   * tabs keep what they had, so you only need new screenshots of tabs that changed.
   */
  function readOne(img) {
    var hint = state.tabFit && state.tabFit.s ? { s: state.tabFit.s } : null;
    var d = RD.detect(img, FIT_LAYOUTS, hint);
    // Not sure it's one of these tabs (say, Breach's Wombgifts page): change nothing.
    if (!(d.fit.score >= RD.MIN_SCORE) || !(d.coverage >= RD.MIN_COVERAGE)) return { error: true };
    state.tabFit = { s: d.fit.s };
    var L = LAYOUT[d.id];
    var res = RD.readTab(img, L.slots, d.fit, digitShapes());
    var got = 0, unsure = 0;
    res.forEach(function (r) {
      lastRead.glyphs[r.id] = r.glyphs;
      delete check[r.id];
      if (r.value === null || r.sure < 0.35) { check[r.id] = true; unsure++; }
      if (r.value === null) return;          // couldn't read it: keep what was there, and flag it
      lastRead.values[r.id] = r.value;
      if (r.value) { state.holdings[r.id] = r.value; got++; } else delete state.holdings[r.id];
    });
    state.tabReads[d.id] = Date.now();
    state.view = d.id;
    if (groupOf(d.id) === 'runes') state.runesPage = d.id;
    // Show what it read: the latest picture, but keep one that needs checking once there is one.
    if (!previewFlagged) { drawPreview(img, d.fit, res, L); previewFlagged = unsure > 0; }
    return { id: d.id, got: got, unsure: unsure };
  }

  function shotSummary() {
    var ok = shotDone.filter(function (r) { return !r.error; }), bad = shotDone.length - ok.length;
    var unsure = 0;
    ok.forEach(function (r) { unsure += r.unsure; });
    var flagged = ok.filter(function (r) { return r.unsure; })[0];
    if (flagged) state.view = flagged.id;          // open a tab that needs checking
    renderTab(); recalc();
    var text = ok.length ? 'Read ' + ok.map(function (r) {
      return layoutName(r.id) + ' (' + (r.got ? r.got + ' kind' + (r.got === 1 ? '' : 's') : 'empty') + ')';
    }).join(', ') + '. ' : '';
    if (bad) {
      text += (ok.length ? 'Couldn’t find a tab it reads in ' + bad + ' of the pictures. ' : 'Couldn’t find a tab it reads in that picture. ') +
        'It reads the currency, Abyss, Breach (Catalysts page), Essence, Liquids, Omens and Runes tabs: show the whole tab and try again. ';
    }
    if (unsure) text += 'Please check the ' + unsure + ' slot' + (unsure === 1 ? '' : 's') + ' outlined in orange: fix any wrong number and it will learn that digit.';
    else if (ok.length) text += 'Every slot read cleanly.';
    shotStatus(text, bad > 0 || unsure > 0);
    if (!ok.length) $('shotPreviewBox').hidden = true;
  }

  /** The tab part of the screenshot, with a box on each slot: green read, orange check, grey empty. */
  function drawPreview(img, fit, res, L) {
    var box = $('shotPreviewBox'), cv = $('shotPreview');
    var b = RD.bounds(L.slots.filter(function (sl) { return !sl.hide; })), pad = 12 * fit.s;
    var sx = Math.max(0, Math.round(fit.ox + fit.s * b[0] - pad)), sy = Math.max(0, Math.round(fit.oy + fit.s * b[1] - pad));
    var sw = Math.min(img.width - sx, Math.round(fit.s * (b[2] - b[0]) + 2 * pad)), sh = Math.min(img.height - sy, Math.round(fit.s * (b[3] - b[1]) + 2 * pad));
    var k = Math.min(1, 640 / sw);
    cv.width = Math.round(sw * k); cv.height = Math.round(sh * k);
    var tmp = document.createElement('canvas');
    tmp.width = sw; tmp.height = sh;
    tmp.getContext('2d').putImageData(img, -sx, -sy, sx, sy, sw, sh);
    var cx = cv.getContext('2d');
    cx.drawImage(tmp, 0, 0, cv.width, cv.height);
    cx.lineWidth = 2;
    cx.font = '600 ' + Math.max(11, Math.round(fit.s * 18 * k)) + 'px ' + getComputedStyle(document.body).fontFamily;
    var at = {};
    L.slots.forEach(function (sl) { at[sl.id] = sl; });
    res.forEach(function (r) {
      var sl = at[r.id];
      if (!sl || (sl.hide && !r.value && !check[r.id])) return;
      var x = (fit.ox + fit.s * sl.x - sx) * k, y = (fit.oy + fit.s * sl.y - sy) * k, zw = fit.s * sl.w * k, zh = fit.s * sl.h * k;
      var col = check[r.id] ? '#f07a4a' : r.value ? '#4ade80' : 'rgba(255,255,255,.25)';
      cx.strokeStyle = col;
      cx.strokeRect(x + 1, y + 1, zw - 2, zh - 2);
      if (r.value || check[r.id]) {
        var label = r.value === null ? '?' : String(r.value);
        var tw = cx.measureText(label).width + 8, th = Math.max(14, Math.min(zw, zh) * 0.26);
        cx.fillStyle = 'rgba(0,0,0,.75)';
        cx.fillRect(x + zw - tw - 2, y + zh - th - 2, tw, th);
        cx.fillStyle = col;
        cx.fillText(label, x + zw - tw + 2, y + zh - th * 0.28 - 2);
      }
    });
    box.hidden = false;
    box.open = Object.keys(check).length > 0;
  }

  /**
   * You fixed a slot the reader flagged as unsure: learn its digit shapes from the number you typed.
   * Other edits (say, after spending some currency) teach nothing, since the picture didn't change.
   */
  function learnFix(id, text) {
    if (!check[id] || !lastRead || !lastRead.glyphs[id] || !lastRead.glyphs[id].length || !RD) return;
    if (String(lastRead.values[id]) === text) return;
    var mine = learnedDigits();
    if (RD.learn(mine, lastRead.glyphs[id], text, 12, digitShapes())) {
      try { localStorage.setItem(DIGITS_KEY, JSON.stringify(mine)); } catch (e) { /* private window: learned for this visit only */ }
      lastRead.values[id] = +text;
    }
  }

  /* ---------- refreshing prices from the page ----------
   * The "Refresh prices" and "Open folder" buttons are links of two private kinds that Windows hands to
   * commands set up by tools/page_buttons.py. The page can't see whether that worked, so it watches
   * for a new prices.js instead: every minute anyway, every 3 seconds for 10 minutes after a click.
   * Reloading a <script> is the only way a page opened from disk can re-read a file next to it.
   */
  var watch = { timer: 0, until: 0, busy: false };
  var SETUP_HELP = 'If no black window opened, set up the page buttons once: click <b>Open folder</b> (or open the tool’s folder yourself), ' +
    'double-click <code>Set up page buttons.cmd</code>, then try again. Or double-click <code>Refresh prices.cmd</code> there.';

  function refreshNote(html, kind) {
    var el = $('refreshNote');
    el.innerHTML = html;
    el.className = 'refresh-note' + (kind ? ' ' + kind : '');
    el.hidden = !html;
  }

  function loadScript(file) {
    return new Promise(function (resolve) {
      var el = document.createElement('script');
      el.src = file + '?t=' + Date.now();
      el.onload = function () { el.remove(); resolve(true); };
      el.onerror = function () { el.remove(); resolve(false); };
      document.head.appendChild(el);
    });
  }

  /** history.js is written right after prices.js, with the same time stamp. Wait a little for it. */
  function loadHistory(stamp, tries) {
    return loadScript('history.js').then(function (ok) {
      var h = window.POE2_HISTORY;
      if (ok && h && h.fetchedAt === stamp) return h;
      if (tries <= 0) return null;
      return new Promise(function (r) { setTimeout(r, 1500); }).then(function () { return loadHistory(stamp, tries - 1); });
    });
  }

  // Hosted: check the small stamp.js every 5 minutes and download prices.js only when it changed.
  var WATCH_MS = HOSTED ? 5 * 60000 : 60000;
  function checkPrices() {
    if (watch.busy) return;
    watch.busy = true;
    var before = prices && prices.fetchedAt;
    (HOSTED ? loadScript('stamp.js').then(function (ok) {
      return ok && window.POE2_STAMP && window.POE2_STAMP !== before ? loadScript('prices.js') : false;
    }) : loadScript('prices.js')).then(function (ok) {
      var p = window.POE2_PRICES;
      if (!ok || !p || !p.leagues || !p.fetchedAt || p.fetchedAt === before) return;
      return loadHistory(p.fetchedAt, 8).then(function (h) {
        prices = p;
        if (h) hist = h;
        marketCache = null; outlookCache = null;
        renderStatus(); recalc();
        if (watch.until) {
          watch.until = 0;
          refreshNote('New prices loaded.', 'ok');
          setTimeout(function () { if ($('refreshNote').className.indexOf('ok') >= 0) refreshNote('', ''); }, 8000);
        }
      });
    }).then(function () {
      if (watch.until && Date.now() > watch.until) {
        watch.until = 0;
        refreshNote('No new prices arrived in 10 minutes. ' + SETUP_HELP, 'warn');
      }
    }, function () {}).then(function () {
      watch.busy = false;
      clearTimeout(watch.timer);
      watch.timer = setTimeout(checkPrices, watch.until ? 3000 : WATCH_MS);
    });
  }

  function startWatching() {
    watch.until = Date.now() + 10 * 60 * 1000;
    refreshNote('Refreshing prices: a small window shows the download. It takes a few seconds, or a few minutes the first time in a while. ' +
      'This page loads the new prices by itself when they arrive. ' + SETUP_HELP, '');
    clearTimeout(watch.timer);
    watch.timer = setTimeout(checkPrices, 3000);
  }

  /* ---------- wiring ---------- */

  var calcTimer = 0;
  function recalc() { clearTimeout(calcTimer); calcTimer = setTimeout(function () { updateSlotTitles(); renderResults(); renderOutlook(); renderSalvage(); }, 120); save(); }
  function renderAll() { renderStatus(); renderAsk(); renderTab(); renderSettings(); renderResults(); renderOutlook(); renderSalvageInputs(); renderSalvage(); }

  function wire() {
    // Don't stop the link: the browser hands it to Windows (it asks first). Just start watching for new prices.
    $('refreshBtn').addEventListener('click', startWatching);
    if (HOSTED) { $('refreshBtn').style.display = 'none'; $('folderBtn').style.display = 'none'; }   // PC-only buttons
    $('league').addEventListener('change', function (e) { state.league = e.target.value; marketCache = null; outlookCache = null; renderStatus(); recalc(); });
    wireCharts();
    $('olBody').addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-olsort]');
      if (!b) return;
      var k = b.getAttribute('data-olsort'), cur = state.olSort || { key: 'name', dir: 1 };
      state.olSort = { key: k, dir: cur.key === k ? -cur.dir : OL_SORT_DEFAULT[k] };
      var ol = outlooks();
      if (ol && !ol.none) { $('olTable').innerHTML = olTableHtml(ol); var nb = $('olTable').querySelector('[data-olsort="' + k + '"]'); if (nb) nb.focus(); }
      save();
    });
    $('olBody').addEventListener('change', function (e) {
      if (e.target.id !== 'olUnit') return;
      state.olUnit = e.target.value;
      var ol = outlooks();
      if (ol && !ol.none) $('olTable').innerHTML = olTableHtml(ol);
      save();
    });
    $('olBody').addEventListener('input', function (e) {
      if (e.target.id !== 'olFind') return;
      olFind = e.target.value;
      var ol = outlooks();
      if (ol && !ol.none) $('olTable').innerHTML = olTableHtml(ol);
    });
    $('target').addEventListener('change', function (e) { state.target = e.target.value; $('targetIco').innerHTML = icon(state.target, 'cur-ico'); recalc(); });
    [['price', 'price'], ['itemGold', 'itemGold'], ['goldHeld', 'goldHeld']].forEach(function (p) {
      $(p[0]).addEventListener('input', function (e) { state[p[1]] = e.target.value.replace(/[^\d]/g, ''); if (p[0] === 'goldHeld') renderVendorHint(); recalc(); });
    });
    var onHolding = function (e) {
      var id = e.target.getAttribute('data-id');
      if (!id) return;
      var n = int(e.target.value);
      if (n) state.holdings[id] = Math.min(n, 1e7); else delete state.holdings[id];
      var slot = e.target.closest('.slot');
      if (slot) slot.classList.toggle('has', !!n);
      recalc();
    };
    $('tab').addEventListener('input', onHolding);
    $('otherCur').addEventListener('input', onHolding);
    // Learn only once you've finished typing (on leaving the box), so half-typed numbers aren't learned.
    $('tab').addEventListener('change', function (e) {
      var id = e.target.getAttribute('data-id');
      if (!id) return;
      var text = String(int(e.target.value));
      learnFix(id, text);
      if (check[id]) { delete check[id]; var sl = e.target.closest('.slot'); if (sl) sl.classList.remove('check'); }
    });
    $('shotOpen').addEventListener('click', function () { $('shotFile').click(); });
    $('shotFile').addEventListener('change', function (e) { readShots(e.target.files); e.target.value = ''; });
    document.addEventListener('paste', function (e) {
      var items = (e.clipboardData && e.clipboardData.items) || [], files = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].kind === 'file' && /^image\//.test(items[i].type)) files.push(items[i].getAsFile());
      }
      if (files.length) { e.preventDefault(); readShots(files); }
    });
    var card = $('tabCard');
    card.addEventListener('dragover', function (e) { e.preventDefault(); card.classList.add('drop'); });
    card.addEventListener('dragleave', function () { card.classList.remove('drop'); });
    card.addEventListener('drop', function (e) {
      e.preventDefault(); card.classList.remove('drop');
      readShots(e.dataTransfer && e.dataTransfer.files);
    });
    $('tab').addEventListener('click', function (e) {
      var b = e.target.closest('[data-lock]');
      if (!b) return;
      var id = b.getAttribute('data-lock');
      if (state.locked[id]) delete state.locked[id]; else state.locked[id] = true;
      var slot = b.closest('.slot'), on = !!state.locked[id];
      slot.classList.toggle('locked', on);
      b.setAttribute('aria-pressed', on);
      b.title = on ? 'Kept: never traded away. Click to allow trading.' : 'Click to keep this: it will never be traded away.';
      recalc();
    });
    $('clearTab').addEventListener('click', function () {
      var ids = itemsOf(state.view).filter(function (id) { return state.holdings[id]; });
      if (!ids.length) return;
      if (!confirm('Clear every amount in the ' + layoutName(state.view) + ' tab? Other tabs keep theirs.')) return;
      ids.forEach(function (id) { delete state.holdings[id]; delete check[id]; });
      delete state.tabReads[state.view];
      renderTab(); recalc();
    });
    var pickTab = function (e) {
      var b = e.target.closest && e.target.closest('[data-view]');
      if (!b || !LAYOUT[b.getAttribute('data-view')]) return;
      state.view = b.getAttribute('data-view');
      if (groupOf(state.view) === 'runes') state.runesPage = state.view;
      renderTab(); save();
    };
    $('tabPick').addEventListener('click', pickTab);
    $('tabPages').addEventListener('click', pickTab);
    $('maxSteps').addEventListener('change', function (e) { state.maxSteps = Math.max(1, Math.min(5, int(e.target.value) || 3)); recalc(); });
    $('speedNow').addEventListener('change', function () { state.patient = false; marketCache = null; recalc(); });
    $('speedWait').addEventListener('change', function () { state.patient = true; marketCache = null; recalc(); });
    $('useVendor').addEventListener('change', function (e) { state.useVendor = e.target.checked; renderVendorHint(); recalc(); });
    $('goldKeep').addEventListener('input', function (e) { state.goldKeep = e.target.value.replace(/[^\d]/g, ''); recalc(); });
    $('capHours').addEventListener('input', function (e) { state.capHours = Math.max(0.25, Math.min(24, parseFloat(e.target.value) || 1)); marketCache = null; recalc(); });
    $('vdAdd').addEventListener('click', function () {
      var id = $('vdItem').value, g = int($('vdPrice').value);
      if (!(g > 0) || !CUR[id]) { $('vdPrice').focus(); return; }
      state.vendor[id] = g;
      $('vdPrice').value = '';
      marketCache = null; renderSettings(); renderVendorHint(); recalc();
    });
    $('vdList').addEventListener('click', function (e) {
      var id = e.target.getAttribute('data-vddel');
      if (!id) return;
      delete state.vendor[id];
      marketCache = null; renderSettings(); renderVendorHint(); recalc();
    });
    [['svAmount', 'amount'], ['svGold', 'gold'], ['svItems', 'items'], ['svPrice', 'price'], ['svGoldPerEx', 'goldPerEx']].forEach(function (p) {
      $(p[0]).addEventListener('input', function (e) {
        var v = e.target.value;
        state.salvage[p[1]] = p[1] === 'amount' || p[1] === 'price' ? v : v.replace(/[^\d]/g, '');
        recalc();
      });
    });
    $('itemCheck').addEventListener('change', function (e) {
      var t = e.target, key = { icType: 'type', icQ: 'q', icS: 'sockets', icPriceId: 'priceId' }[t.name || t.id];
      if (key) { state.itemCheck[key] = t.value; recalc(); }
    });
    [['icPrice', 'price'], ['icGold', 'gold'], ['icItems', 'items']].forEach(function (p) {
      $(p[0]).addEventListener('input', function (e) {
        state.itemCheck[p[1]] = p[1] === 'price' ? e.target.value : e.target.value.replace(/[^\d]/g, '');
        recalc();
      });
    });
    $('svQ').addEventListener('input', function (e) { state.salvage.quality = e.target.value.replace(/[^\d]/g, ''); recalc(); });
    $('svS').addEventListener('input', function (e) { state.salvage.sockets = e.target.value.replace(/[^\d]/g, ''); recalc(); });
    $('svAmount2').addEventListener('input', function (e) { state.salvage.amount2 = e.target.value; recalc(); });
    $('svQuick').addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-svuse]');
      if (!b) return;
      var i = +b.getAttribute('data-svuse'), k = null;
      SALVAGE_GROUPS.forEach(function (g) { g.kinds.forEach(function (k0) { if (i-- === 0) k = salvageKind(g, k0); }); });
      if (!k) return;
      state.salvage.amount = String(k.parts[0] ? k.parts[0].amount : 0); state.salvage.id = k.parts[0] ? k.parts[0].id : state.salvage.id;
      state.salvage.amount2 = k.parts[1] ? String(k.parts[1].amount) : ''; if (k.parts[1]) state.salvage.id2 = k.parts[1].id;
      state.salvage.price = '';
      renderSalvageInputs(); recalc();
      $('svAmount').focus(); $('svAmount').scrollIntoView({ block: 'center' });
    });
    [['svGives', 'id'], ['svGives2', 'id2'], ['svSell', 'sellTo'], ['svPriceId', 'priceId'], ['svQuote', 'quote']].forEach(function (p) {
      $(p[0]).addEventListener('change', function (e) { state.salvage[p[1]] = e.target.value; recalc(); });
    });
    $('cost').addEventListener('input', function (e) { state.cost = Math.max(0, Math.min(20, parseFloat(e.target.value) || 0)); marketCache = null; recalc(); });
    $('minPerHour').addEventListener('input', function (e) { state.minPerHour = Math.max(0, int(e.target.value)); marketCache = null; recalc(); });
    $('hubList').addEventListener('change', function (e) {
      var id = e.target.getAttribute('data-hub');
      if (!id) return;
      state.hubs = state.hubs.filter(function (h) { return h !== id; });
      if (e.target.checked) state.hubs.push(id);
      recalc();
    });
    // A ratio typed into a selling comparison: saved as one of your own ratios; empty removes it.
    var ownRatioInput = function (e) {
      var t = e.target;
      if (!t.matches || !t.matches('input[data-ovhave]')) return;
      var have = t.getAttribute('data-ovhave'), want = t.getAttribute('data-ovwant'), x = parseFloat(t.value);
      if (!CUR[have] || !CUR[want]) return;
      state.overrides = state.overrides.filter(function (o) { return !(o.want === want && o.have === have); });
      if (x > 0) state.overrides.push({ want: want, have: have, ratio: t.getAttribute('data-ovflip') === '1' ? 1 / x : x });
      marketCache = null; renderSettings(); recalc();
    };
    $('svOut').addEventListener('change', ownRatioInput);
    $('icOut').addEventListener('change', ownRatioInput);
    $('ovAdd').addEventListener('click', function () {
      var want = $('ovWant').value, have = $('ovHave').value, ratio = parseFloat($('ovRatio').value);
      if (!(ratio > 0) || want === have) { $('ovRatio').focus(); return; }
      state.overrides = state.overrides.filter(function (o) { return !(o.want === want && o.have === have); });
      state.overrides.push({ want: want, have: have, ratio: ratio });
      $('ovRatio').value = '';
      marketCache = null; renderSettings(); recalc();
    });
    $('ovList').addEventListener('click', function (e) {
      var i = e.target.getAttribute('data-ovdel');
      if (i === null) return;
      state.overrides.splice(+i, 1);
      marketCache = null; renderSettings(); recalc();
    });
  }

  wire();
  renderAll();
  watch.timer = setTimeout(checkPrices, WATCH_MS);
})();
