/* POE2 Exchange Planner: where currency prices are heading, and what to do about it.
 *
 * Input: hour-by-hour values from PoeExchangeMarket.hourly() (each currency in Exalted Orbs).
 *
 * The forecast is deliberately simple, and it says how well it has done so far. It works on the
 * logarithm of the value, so a trend is a steady % change per hour (Holt's method with a fading trend):
 *   1. Level: after each hour, move the estimate of "the price now" most of the way to that hour's
 *      price (ALPHA of the gap). So the forecast always starts from about the latest real price.
 *   2. Trend: the % change per hour, nudged by each hour's change (BETA of the gap). When a rise
 *      stalls, the trend shrinks within hours instead of carrying on.
 *   3. Forward, the trend fades (DAMP per hour), because rushes slow down.
 *   4. The range grows with time, from how far each hour's price landed from the last forecast.
 * The three settings are picked per league (choose()): the mix that would have predicted that
 * league's busiest currencies best, 24 hours ahead, over the past days, each currency counting
 * equally (its misses measured against its own "no change" misses, so one wild currency can't
 * decide for all). Each currency's own replay then sets how wide its range must be to have held the
 * real price 8 times out of 10, and gives its track record against simply guessing "no change".
 *
 * advise() turns forecasts plus your holdings into tips: turn spare gold into currency through vendor
 * Scrolls of Wisdom, or swap a currency that's expected to fall for one expected to rise, when the
 * expected gain beats the cost of the trades.
 *
 * Plain JavaScript, no dependencies. window.PoeExchangeForecast in the page; require() in Node.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PoeExchangeForecast = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var HOUR = 3600;
  var WINDOW = 48;         // hours of recent one-hour misses used for the range
  var DEFAULTS = { alpha: 0.5, beta: 0.15, damp: 0.95, spread: 1 };
  var GRID = { alpha: [0.3, 0.5, 0.8], beta: [0.05, 0.15, 0.3], damp: [0.9, 0.95, 0.98] };
  var Z80 = 1.2816;        // 80% range: 10% chance above it, 10% below

  /** One currency's history as { t: hours (unix/3600), y: log value, w: weight } (gaps skipped). */
  function series(hourly, id, inverse) {
    var v = hourly.values[id], vol = hourly.volume[id] || [];
    if (!v) return null;
    var vols = vol.filter(function (x) { return x > 0; }).sort(function (a, b) { return a - b; });
    var med = vols.length ? vols[Math.floor(vols.length / 2)] : 1;
    var out = { t: [], y: [], w: [] };
    for (var i = 0; i < v.length; i++) {
      if (!(v[i] > 0)) continue;
      out.t.push(hourly.hours[i] / HOUR + 1);         // the value holds at the END of that hour
      out.y.push(inverse ? -Math.log(v[i]) : Math.log(v[i]));
      out.w.push(Math.min(1, (vol[i] || 0) / (med || 1)));   // a quiet hour counts less
    }
    return out;
  }

  /** 1 + k + k^2 + ... : how much of the trend adds up over h hours when it fades by k each hour. */
  function fade(k, h) { return k >= 1 ? h : k * (1 - Math.pow(k, h)) / (1 - k); }

  /**
   * Run the smoothing through the whole series. states[i] is what was known right after hour i:
   * { level, trend, sigma } (sigma: typical one-hour miss lately, in logs).
   */
  function smooth(s, prm) {
    var a0 = prm.alpha, b0 = prm.beta, k = prm.damp;
    var l = s.y[0], b = 0, states = [], misses = [];
    states.push({ level: l, trend: 0, sigma: 0 });
    for (var i = 1; i < s.y.length; i++) {
      var dt = Math.max(1, Math.round(s.t[i] - s.t[i - 1]));
      var pred = l + b * fade(k, dt);
      var e = s.y[i] - pred;
      misses.push({ t: s.t[i], e: Math.abs(e) / Math.sqrt(dt) });
      var a = a0 * Math.max(0.25, s.w[i]);              // a quiet hour moves the level less
      var lNew = pred + a * e;
      b = b0 * (lNew - l) / dt + (1 - b0) * b * Math.pow(k, dt);
      l = lNew;
      // Typical one-hour miss over the last WINDOW hours (robust: median absolute miss x 1.48).
      var recent = misses.filter(function (m) { return s.t[i] - m.t < WINDOW; }).map(function (m) { return m.e; }).sort(function (x, y) { return x - y; });
      var sigma = recent.length ? 1.4826 * recent[Math.floor(recent.length / 2)] : 0;
      states.push({ level: l, trend: b, sigma: sigma });
    }
    return states;
  }

  /** Forecast `h` hours ahead from a state: { mean, sd } in logs. */
  function project(st, h, prm) {
    var mean = st.level + st.trend * fade(prm.damp, h);
    // Holt's range: each future hour's surprise moves the level (alpha) and the trend (alpha * beta).
    var v = 1;
    for (var j = 1; j < h; j++) { var c = prm.alpha * (1 + prm.beta * fade(prm.damp, j)); v += c * c; }
    return { mean: mean, sd: (prm.spread || 1) * st.sigma * Math.sqrt(v) };
  }

  /**
   * Replay the method on the past: at each hour with at least a day of history behind it and a
   * real value `horizon` hours later, forecast and compare. Returns how it did against "no change",
   * plus the misses measured in forecast ranges (z), used to size the ranges honestly.
   */
  function backtest(s, horizon, prm, states) {
    horizon = horizon || 24;
    prm = prm || DEFAULTS;
    states = states || smooth(s, prm);
    var errM = [], errN = [], z = [], hits = 0, calls = 0, inside = 0;
    for (var k = 0; k < s.t.length; k++) {
      if (s.t[k] - s.t[0] < 24) continue;
      var j = -1;
      for (var q = k + 1; q < s.t.length; q++) {
        if (Math.abs(s.t[q] - s.t[k] - horizon) <= 1) { j = q; break; }
        if (s.t[q] - s.t[k] > horizon + 1) break;
      }
      if (j < 0) continue;
      var p = project(states[k], Math.round(s.t[j] - s.t[k]), prm);
      var actual = s.y[j] - s.y[k], said = p.mean - s.y[k];
      errM.push(Math.abs(p.mean - s.y[j]));
      errN.push(Math.abs(actual));
      if (p.sd > 0) z.push(Math.abs(p.mean - s.y[j]) / p.sd);
      if (Math.abs(said) > 0.01 && Math.abs(actual) > 0.01) { calls++; if (said * actual > 0) hits++; }
      if (Math.abs(p.mean - s.y[j]) <= Z80 * p.sd) inside++;
    }
    var n = errM.length;
    if (!n) return { n: 0, sumModel: 0, sumNaive: 0, z: [] };
    var mean = function (a) { return a.reduce(function (x, y) { return x + y; }, 0) / a.length; };
    var mM = mean(errM), mN = mean(errN);
    return {
      n: n,
      horizon: horizon,
      errModel: Math.exp(mM) - 1,       // typical miss, as a fraction of the price (0.08 = 8%)
      errNaive: Math.exp(mN) - 1,       // the same for "no change"
      skill: mN > 0 ? 1 - mM / mN : 0,  // above 0: better than "no change"
      hits: hits, calls: calls,         // got the direction right, out of the times both moved over 1%
      inside: inside / n,               // share of real values inside the 80% range (0.8 is right)
      sumModel: mM * n, sumNaive: mN * n, z: z
    };
  }

  /** How wide the range must be (times the plain Holt range) to have held 8 of 10 real prices. */
  function spreadFrom(z, fallback) {
    if (z.length < 12) return fallback;
    z = z.slice().sort(function (x, y) { return x - y; });
    return Math.max(0.3, Math.min(6, z[Math.floor(z.length * 0.8)] / Z80));
  }

  /**
   * Pick the settings for this league: try every mix in GRID on the given (busy) currencies' past and
   * keep the one whose 24-hour forecasts missed least, each currency counting equally (its misses
   * divided by its own "no change" misses). Returns { alpha, beta, damp, spread, skill, n }; skill is
   * the average share by which it beat "no change", spread the range width for currencies with
   * too little history of their own.
   */
  function choose(hourly, ids) {
    var list = ids.map(function (id) { return series(hourly, id); }).filter(function (x) { return x && x.t.length >= 12; });
    var best = null, bestScore = Infinity;
    GRID.alpha.forEach(function (a) {
      GRID.beta.forEach(function (b) {
        GRID.damp.forEach(function (d) {
          var prm = { alpha: a, beta: b, damp: d, spread: 1 }, ratio = 0, used = 0, n = 0, z = [];
          list.forEach(function (s) {
            var r = backtest(s, 24, prm);
            if (!r.n || !(r.sumNaive > 0)) return;
            ratio += r.sumModel / r.sumNaive; used++; n += r.n; z = z.concat(r.z);
          });
          if (used && ratio / used < bestScore) { bestScore = ratio / used; best = { alpha: a, beta: b, damp: d, skill: 1 - ratio / used, n: n, z: z }; }
        });
      });
    });
    if (!best) return Object.assign({ skill: 0, n: 0 }, DEFAULTS);
    best.spread = spreadFrom(best.z, 1);
    delete best.z;
    return best;
  }

  /** The smoothed price's change over the last 24 hours (or as far back as the history goes). */
  function lastDay(s, states) {
    var n = s.t.length - 1, i = n;
    while (i > 0 && s.t[n] - s.t[i - 1] <= 24) i--;
    return Math.exp(states[n].level - states[i].level) - 1;
  }

  /**
   * The outlook for one currency: history points, the price now, forecast path with its 80% range,
   * and the track record. opts: the settings from choose(); `inverse` shows it upside down.
   */
  function outlook(hourly, id, opts) {
    opts = opts || {};
    var prm = { alpha: opts.alpha || DEFAULTS.alpha, beta: opts.beta || DEFAULTS.beta, damp: opts.damp || DEFAULTS.damp,
                spread: opts.spread || DEFAULTS.spread };
    var s = series(hourly, id, opts.inverse);
    if (!s || s.t.length < 12) return null;
    var states = smooth(s, prm), st = states[states.length - 1], tEnd = s.t[s.t.length - 1];
    // This currency's own replay sets its range width. Too little history of its own: the plain, wider
    // Holt range (or the league's, if that's wider).
    var raw = backtest(s, 24, { alpha: prm.alpha, beta: prm.beta, damp: prm.damp, spread: 1 }, states);
    prm.spread = spreadFrom(raw.z || [], Math.max(1, prm.spread));
    var path = [];
    for (var h = 0; h <= 72; h += 3) {
      var p = project(st, h, prm);
      path.push({ t: (tEnd + h) * HOUR, mean: Math.exp(p.mean), lo: Math.exp(p.mean - Z80 * p.sd), hi: Math.exp(p.mean + Z80 * p.sd) });
    }
    var at = function (h) {
      var p = project(st, h, prm);
      return { mean: Math.exp(p.mean), lo: Math.exp(p.mean - Z80 * p.sd), hi: Math.exp(p.mean + Z80 * p.sd),
               change: Math.exp(p.mean - st.level) - 1, logChange: p.mean - st.level, sd: p.sd };
    };
    var record = backtest(s, 24, prm, states);
    delete record.z;
    return {
      id: id,
      inverse: !!opts.inverse,
      points: s.t.map(function (t, i) { return { t: t * HOUR, v: Math.exp(s.y[i]) }; }),
      now: Math.exp(st.level),              // the smoothed price now: close to the last hour's price
      last: Math.exp(s.y[s.y.length - 1]),  // the last hour's price itself
      perDay: lastDay(s, states),           // how much the price moved over the last 24 hours
      h24: at(24),
      h72: at(72),
      path: path,
      settings: prm,
      record: record
    };
  }

  /** Chance a normal variable with this mean and spread comes out above zero. */
  function chanceAbove(mean, sd) {
    if (!(sd > 0)) return mean > 0 ? 1 : 0;
    var z = mean / sd / Math.SQRT2;
    // erf, Abramowitz-Stegun 7.1.26
    var t = 1 / (1 + 0.3275911 * Math.abs(z));
    var e = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
    return 0.5 * (1 + (z >= 0 ? e : -e));
  }

  /** A forecast is only acted on if its track record beats "no change" (or there's too little to judge). */
  function trusted(o) { return !!o && (!o.record.n || o.record.n < 8 || o.record.skill > 0); }

  // Thin markets (a few trades a day) give forecasts like "+37,000% in 3 days". A forecast is worth showing
  // only if its 3-day range spans at most JUMPY_RANGE times from low to high and it expects at most a
  // JUMPY_MOVE-fold move either way. On 14 Dec 2026: 72 of 440 items passed, and 23 of the 30 busiest.
  var JUMPY_RANGE = 6, JUMPY_MOVE = 3;
  function usable(o) {
    if (!o || !o.h72 || !(o.h72.lo > 0) || !(o.h72.hi > 0)) return false;
    var move = 1 + o.h72.change;
    return o.h72.hi / o.h72.lo <= JUMPY_RANGE && move <= JUMPY_MOVE && move >= 1 / JUMPY_MOVE;
  }

  /**
   * Tips for what to do with your currency and gold over the next `horizon` hours (default 72).
   *   P:        the planner API (PoeExchangePlanner);  market: a planner market (with vendor prices)
   *   outlooks: { id: outlook() }, Exalted being the measuring stick (always "no change")
   *   holdings, locked, goldHeld, goldKeep (gold to leave alone), maxSteps
   *   majors:   currencies worth moving into (the busy ones)
   *   exalted:  the id of the Exalted Orb
   * Returns { gold: tip or null, swaps: [tip, ...] }, best first. Each tip carries the planner's route.
   */
  function advise(input) {
    var P = input.P, m = input.market, horizon = input.horizon || 72;
    var EX = input.exalted, maxSteps = input.maxSteps || 3;
    var key = horizon <= 24 ? 'h24' : 'h72';
    var o = input.outlooks || {};
    function drift(id) {
      if (id === EX) return { d: 0, sd: 0, ok: true };
      var x = o[id];
      return x && usable(x) ? { d: x[key].logChange, sd: x[key].sd, ok: trusted(x) } : null;   // too jumpy: no tips from it
    }
    var majors = (input.majors || []).filter(function (id) { return id === EX || o[id]; });
    if (majors.indexOf(EX) < 0) majors.unshift(EX);
    var out = { gold: null, swaps: [], goldWorth: 0 };

    // 1. Spare gold -> currency through a vendor. Also tells us what gold is worth in Exalted.
    var spare = Math.max(0, (input.goldHeld || 0) - (input.goldKeep || 0));
    var bestRate = null;
    majors.forEach(function (b) {
      var probe = P.convert(m, P.GOLD, 1e9, b, maxSteps, 0);    // the cheapest gold route, ignoring how much gold you have
      if (!probe || !probe.got) return;
      var perEx = probe.gold / (probe.got * m.value(b));
      if (!bestRate || perEx < bestRate) bestRate = perEx;
    });
    out.goldWorth = bestRate ? 1 / bestRate : 0;                 // Exalted per gold
    if (spare > 0 && bestRate) {
      var bestGold = null;
      majors.forEach(function (b) {
        var c = P.convert(m, P.GOLD, spare, b, maxSteps, 0);
        if (!c || !c.got) return;
        var dr = drift(b);
        var worth = c.got * m.value(b), later = worth * Math.exp(dr && dr.ok ? dr.d : 0);
        var tip = { to: b, route: c, worth: worth, later: later, goldPerEx: c.gold / worth,
                    change: dr ? Math.exp(dr.d) - 1 : 0, chance: dr ? chanceAbove(dr.d, dr.sd) : 0.5,
                    trusted: !!(dr && dr.ok), capped: c.gold < spare * 0.98 };
        if (!bestGold || tip.later / c.gold > bestGold.later / bestGold.route.gold) bestGold = tip;
      });
      out.gold = bestGold;
    }

    // 2. Swaps: a currency you hold that's expected to fall behind another busy currency.
    Object.keys(input.holdings || {}).forEach(function (a) {
      var have = Math.floor(input.holdings[a] || 0), va = m.value(a);
      if (!(have > 0) || (input.locked || {})[a] || !(va > 0)) return;
      if (have * va < (input.minWorth || 10)) return;
      var da = drift(a);
      if (!da) return;
      var best = null;
      majors.forEach(function (b) {
        if (b === a) return;
        var db = drift(b);
        if (!db) return;
        var edge = db.d - da.d, sd = Math.sqrt(da.sd * da.sd + db.sd * db.sd);
        if (!(edge > 0)) return;
        var c = P.convert(m, a, have, b, maxSteps, out.goldWorth);
        if (!c || !c.got) return;
        var cost = c.loss + c.gold * out.goldWorth;                // in Exalted, gold at what vendor gold buys
        var gain = c.used * va * (Math.exp(edge) - 1) - cost;
        if (!(gain > 0)) return;
        var tip = { from: a, to: b, route: c, have: have, gain: gain, cost: cost, edge: Math.exp(edge) - 1,
                    chance: chanceAbove(edge - cost / (c.used * va), sd), trusted: da.ok && db.ok,
                    fromChange: Math.exp(da.d) - 1, toChange: Math.exp(db.d) - 1 };
        if (!best || tip.gain * tip.chance > best.gain * best.chance) best = tip;
      });
      if (best && best.chance >= (input.minChance || 0.65)) out.swaps.push(best);
    });
    out.swaps.sort(function (x, y) { return y.gain * y.chance - x.gain * x.chance; });
    return out;
  }

  return { outlook: outlook, advise: advise, choose: choose, chanceAbove: chanceAbove, trusted: trusted, usable: usable,
           JUMPY_RANGE: JUMPY_RANGE, JUMPY_MOVE: JUMPY_MOVE,
           _internal: { series: series, smooth: smooth, project: project, backtest: backtest, fade: fade },
           DEFAULTS: DEFAULTS, GRID: GRID };
});
