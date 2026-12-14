/* POE2 Exchange Planner: turn the hourly exchange history into prices the planner can use.
 *
 * Input: window.POE2_PRICES from tools/fetch_prices.py. For each league, a list of currency pairs,
 * and for each pair one row per recent hour:
 *   [hour index, volA, volB, lowRatioA, lowRatioB, highRatioA, highRatioB, lowStockA, lowStockB, highStockA, highStockB]
 * volA and volB are how many of each side changed hands that hour, so volB / volA is the average
 * ratio actually traded (units of B per unit of A).
 *
 * Output (see build()):
 *   values  - what one unit of each currency is worth in Exalted Orbs. Every pair gives a ratio between
 *             two currencies; the values are the single set of prices that fits all those ratios best,
 *             with busier pairs counting more (a weighted least-squares fit on the logarithms).
 *   pairs   - 'a>b': B per A for every pair that traded, minus the trading cost (see `cost`).
 *   info    - per pair: traded volume, worth in Exalted, ratio range, most stock seen.
 * Newer hours count more: weights 1, 1/2, 1/4, ... by age.
 *
 * hourly() does the same fit for every hour of a longer history (window.POE2_HISTORY), one hour at a
 * time, so the price outlook can see how each currency's value moved.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PoeExchangeMarket = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var EXALTED = 'Metadata/Items/Currency/CurrencyAddModToRare';

  function leagues(prices) {
    return prices && prices.leagues ? Object.keys(prices.leagues) : [];
  }

  /** Combine a pair's hourly rows. Returns null if nothing traded. */
  function combine(rows) {
    var wa = 0, wb = 0, va = 0, vb = 0, lo = Infinity, hi = 0, stockA = 0, stockB = 0;
    rows.forEach(function (r) {
      var w = Math.pow(0.5, r[0]);
      if (!(r[1] > 0 && r[2] > 0)) return;
      wa += w * r[1]; wb += w * r[2];
      va += r[1]; vb += r[2];
      // ratio range as B per A
      var rLo = r[4] / r[3], rHi = r[6] / r[5];
      if (rLo > 0 && isFinite(rLo)) { lo = Math.min(lo, rLo, rHi); hi = Math.max(hi, rLo, rHi); }
      stockA = Math.max(stockA, r[9] || 0); stockB = Math.max(stockB, r[10] || 0);
    });
    if (!(wa > 0 && wb > 0)) return null;
    return { rate: wb / wa, volA: va, volB: vb, low: isFinite(lo) ? lo : null, high: hi || null,
             stockA: stockA, stockB: stockB };
  }

  /**
   * First guess: price each currency through its busiest trade with something already priced,
   * starting from Exalted = 1 (like growing a tree along the busiest pairs).
   */
  function treeValues(edges, anchor) {
    var values = {};
    values[anchor] = 1;
    for (;;) {
      var best = null, bestEx = 0;
      edges.forEach(function (e) {
        var ka = e.a in values, kb = e.b in values;
        if (ka === kb) return;
        var ex = ka ? values[e.a] * e.volA : values[e.b] * e.volB;
        if (ex > bestEx) { bestEx = ex; best = e; }
      });
      if (!best) break;
      if (best.a in values) values[best.b] = values[best.a] / best.rate;
      else values[best.a] = values[best.b] * best.rate;
    }
    return values;
  }

  /**
   * Refine: the values that best fit every pair's ratio, each pair counting in proportion to the value
   * it moved (weighted least squares on log prices, Gauss-Seidel sweeps). Pairs that barely traded
   * then hardly move the answer, which matters: thin pairs often trade at odd ratios.
   */
  function fitValues(edges, anchor, start) {
    var x = {}, adj = {};
    edges.forEach(function (e) {
      if (!(e.a in start) || !(e.b in start) || !(e.w > 0)) return;
      (adj[e.a] = adj[e.a] || []).push({ other: e.b, d: Math.log(e.rate), w: e.w });   // x_a - x_b = log(rate)
      (adj[e.b] = adj[e.b] || []).push({ other: e.a, d: -Math.log(e.rate), w: e.w });
    });
    Object.keys(start).forEach(function (id) { x[id] = Math.log(start[id]); });
    var ids = Object.keys(adj);
    for (var it = 0; it < 500; it++) {
      var moved = 0;
      ids.forEach(function (id) {
        if (id === anchor) return;
        var s = 0, ws = 0;
        adj[id].forEach(function (n) { s += n.w * (x[n.other] + n.d); ws += n.w; });
        if (ws > 0) { var nx = s / ws; moved = Math.max(moved, Math.abs(nx - x[id])); x[id] = nx; }
      });
      if (moved < 1e-10) break;
    }
    var values = {};
    Object.keys(start).forEach(function (id) { values[id] = Math.exp(x[id] - x[anchor]); });
    return values;
  }

  /**
   * Prices for one league.
   *   cost:    fraction of value a trade loses to the market (default 0.01 = 1%). The history only gives
   *            the average ratio traded, not the gap between buyers and sellers, so this stands in for it.
   *   patient: true = you place orders at the fair ratio and wait for them to fill, instead of taking the
   *            ratio people traded at recently. Every traded pair then uses the fitted values, less `cost`.
   */
  function build(prices, league, opts) {
    opts = opts || {};
    var cost = typeof opts.cost === 'number' && opts.cost >= 0 && opts.cost < 0.5 ? opts.cost : 0.01;
    var list = (prices && prices.leagues && prices.leagues[league]) || [];
    var info = {}, edges = [];
    list.forEach(function (p) {
      var c = combine(p[2]);
      if (!c) return;
      info[p[0] + '>' + p[1]] = c;
      edges.push({ a: p[0], b: p[1], rate: c.rate, volA: c.volA, volB: c.volB, w: 1 });
    });
    // Busiest-path guess first, then a fit where each pair counts by the value it moved.
    var guess = treeValues(edges, EXALTED);
    edges.forEach(function (e) {
      var ex = guess[e.a] ? guess[e.a] * e.volA : (guess[e.b] ? guess[e.b] * e.volB : 0);
      e.w = ex;
      e.ex = ex;
    });
    var values = fitValues(edges, EXALTED, guess);
    // A pair's average can sit above the fitted value (someone sold cheap last hour). Such a deal is
    // usually gone by the time you place an order, so never count on a trade beating the fitted value:
    // each direction uses the worse of "the pair's average" and "the fitted value".
    var pairs = {}, pairInfo = {};
    function capped(a, b, rate) {
      var fair = values[a] && values[b] ? values[a] / values[b] : Infinity;
      if (opts.patient && isFinite(fair)) return fair * (1 - cost);
      return Math.min(rate, fair) * (1 - cost);
    }
    edges.forEach(function (e) {
      var c = info[e.a + '>' + e.b], hours = (prices.hours || []).length || 1;
      var base = { volume: e.ex, perHour: e.ex / hours };
      pairs[e.a + '>' + e.b] = capped(e.a, e.b, c.rate);
      pairs[e.b + '>' + e.a] = capped(e.b, e.a, 1 / c.rate);
      // perHourUnits: how many units of the currency you'd receive change hands per hour, on average.
      pairInfo[e.a + '>' + e.b] = Object.assign({ rate: c.rate, low: c.low, high: c.high, stockGet: c.stockB, traded: c.volB,
                                                  perHourUnits: c.volB / hours }, base);
      pairInfo[e.b + '>' + e.a] = Object.assign({ rate: 1 / c.rate, low: c.high ? 1 / c.high : null, high: c.low ? 1 / c.low : null,
                                                  stockGet: c.stockA, traded: c.volA, perHourUnits: c.volA / hours }, base);
    });
    var newest = prices && prices.hours && prices.hours.length ? prices.hours[0] : null;
    return {
      league: league,
      values: values,
      pairs: pairs,
      info: pairInfo,
      cost: cost,
      hourStart: newest,                          // Unix seconds, UTC
      hourEnd: newest ? newest + 3600 : null,
      hours: prices && prices.hours ? prices.hours.length : 0
    };
  }

  /**
   * Each currency's value in Exalted, hour by hour, from a longer history (window.POE2_HISTORY).
   * Each hour gets its own fit, like build() does for the recent hours.
   * Returns { hours: [unix seconds, oldest first], values: { id: [value or null per hour] },
   *           volume: { id: [Exalted worth traded per hour] } } or null if the league isn't there.
   */
  function hourly(history, league) {
    var list = history && history.leagues && history.leagues[league];
    if (!list || !history.hours) return null;
    var H = history.hours.length, byHour = [];
    for (var i = 0; i < H; i++) byHour.push([]);
    list.forEach(function (p) {
      p[2].forEach(function (r) {
        if (r[1] > 0 && r[2] > 0 && byHour[r[0]]) byHour[r[0]].push({ a: p[0], b: p[1], rate: r[2] / r[1], volA: r[1], volB: r[2], w: 1 });
      });
    });
    var hours = [], fits = [];
    for (var h = H - 1; h >= 0; h--) {           // the file lists newest first
      var edges = byHour[h];
      if (!edges.length) continue;
      var guess = treeValues(edges, EXALTED);
      if (Object.keys(guess).length < 3) continue;
      var vol = {};
      edges.forEach(function (e) {
        e.w = guess[e.a] ? guess[e.a] * e.volA : (guess[e.b] ? guess[e.b] * e.volB : 0);
        vol[e.a] = (vol[e.a] || 0) + e.w; vol[e.b] = (vol[e.b] || 0) + e.w;
      });
      hours.push(history.hours[h]);
      fits.push({ values: fitValues(edges, EXALTED, guess), vol: vol });
    }
    var values = {}, volume = {};
    fits.forEach(function (f, t) {
      Object.keys(f.values).forEach(function (id) {
        if (!values[id]) { values[id] = new Array(fits.length).fill(null); volume[id] = new Array(fits.length).fill(0); }
        values[id][t] = f.values[id];
        volume[id][t] = f.vol[id] || 0;
      });
    });
    return { hours: hours, values: values, volume: volume };
  }

  return { build: build, hourly: hourly, leagues: leagues, EXALTED: EXALTED,
           _internal: { combine: combine, treeValues: treeValues, fitValues: fitValues } };
});
