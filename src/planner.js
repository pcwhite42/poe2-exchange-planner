/* POE2 Exchange Planner: find the best ways through the Currency Exchange to pay an item price.
 *
 * You hold some currencies, and maybe some gold. An item costs P of one currency (the "target").
 * Every exchange trade costs gold, and every trade gives up a little value to the market. Vendors
 * also sell a few currencies for gold (Scroll of Wisdom: 25 gold each), so gold itself can be turned
 * into currency: buy Scrolls of Wisdom, sell them for Exalted, trade those for a Divine. This file finds:
 *   - the route that spends the least gold,
 *   - the route that loses the least currency value,
 *   - a middle route between the two,
 * and the full set of "no route beats it on both counts" choices in between (the frontier).
 *
 * Words used below:
 *   value   - what one unit of a currency is worth, in one shared unit (the "base", e.g. Exalted Orbs).
 *   rate    - how many units of currency B one unit of A buys on the exchange.
 *   loss    - value given minus value received, summed over every trade. Leftover currency you
 *             keep (change from a big trade) is NOT a loss: you still have it. Gold has no value
 *             here (it's counted on its own), so buying from a vendor is a value GAIN (negative loss).
 *   fee     - the gold cost of a trade. feeSide says which side of the trade it is counted on.
 *   step    - one trade or one vendor purchase. maxSteps caps how many a chain may use.
 *   cap     - the most units one order can expect to get, from how much that pair usually trades.
 *
 * Plain JavaScript, no dependencies, no network. In the page it attaches window.PoeExchangePlanner;
 * in Node, require() returns the same object (tests: node --test tests/).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PoeExchangePlanner = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var EPS = 1e-9;
  var MAX_STEPS = 300;        // largest DP grid; bigger amounts are counted in steps of several units
  var DEFAULT_HUBS = ['exalted', 'divine', 'chaos'];
  var GOLD = 'gold';          // the id used for your gold when it pays a vendor
  var LABELS = 5;             // chains kept per currency by the path search

  function num(x) { return typeof x === 'number' && isFinite(x) ? x : NaN; }

  /**
   * Build the market the planner works on.
   *   values:  { id: value in base units }            (needed for every currency that can be used)
   *   fees:    { id: gold per unit }                  (from the game's CurrencyExchange table)
   *   pairs:   { 'a>b': units of b per unit of a }    (optional: real quotes for a direction)
   *   caps:    { 'a>b': most units of b per order }   (optional: missing = no limit)
   *   vendor:  { id: gold per unit }                  (optional: currencies vendors sell for gold)
   *   spread:  fraction of value lost on a trade with no real quote (default 0.02 = 2%)
   *   feeSide: 'receive' (gold per unit you get) or 'give' (gold per unit you pay). Default 'receive'.
   *            In PoE2 the fee is per unit of the currency you ask for ("I Want"), paid when you place
   *            the order, so 'receive' is right for the game.
   *   derive:  false = only trade pairs listed in `pairs` (pairs nobody traded are skipped). Default true.
   */
  function makeMarket(opts) {
    opts = opts || {};
    var values = opts.values || {}, fees = opts.fees || {}, pairs = opts.pairs || {};
    var caps = opts.caps || {}, vendor = opts.vendor || {};
    var spread = num(opts.spread);
    if (!(spread >= 0 && spread < 1)) spread = 0.02;
    var feeSide = opts.feeSide === 'give' ? 'give' : 'receive';
    var derive = opts.derive !== false;
    var into = null;
    var m = {
      spread: spread,
      feeSide: feeSide,
      value: function (id) { var v = num(values[id]); return v > 0 ? v : NaN; },
      fee: function (id) { var f = num(fees[id]); return f >= 0 ? f : 0; },
      cap: function (a, b) { var c = num(caps[a + '>' + b]); return c >= 0 ? c : Infinity; },
      vendorPrice: function (id) { var p = num(vendor[id]); return p > 0 ? p : NaN; },
      /** { rate, kind: 'pair' | 'derived' } or null when there's no way to price the trade. */
      quote: function (a, b) {
        if (a === b) return null;
        var p = num(pairs[a + '>' + b]);
        if (p > 0) return { rate: p, kind: 'pair' };
        if (!derive) return null;
        var va = num(values[a]), vb = num(values[b]);
        if (va > 0 && vb > 0) return { rate: (va / vb) * (1 - spread), kind: 'derived' };
        return null;
      },
      /** The currencies (and GOLD, for vendor items) you can turn straight into `b`. */
      into: function (b) {
        if (!into) {
          into = {};
          var ids = {};
          Object.keys(values).forEach(function (k) { ids[k] = 1; });
          Object.keys(pairs).forEach(function (k) { var p = k.split('>'); ids[p[0]] = 1; ids[p[1]] = 1; });
          var list = Object.keys(ids);
          list.forEach(function (y) {
            into[y] = list.filter(function (x) { return x !== y && m.quote(x, y); });
            if (m.vendorPrice(y) > 0 && m.value(y) > 0) into[y].push(GOLD);
          });
        }
        return into[b] || [];
      }
    };
    return m;
  }

  /** Buy `want` units of `to` from a vendor with gold. Gold counts as spent, the currency as value gained. */
  function vendorBuy(market, to, want) {
    var p = market.vendorPrice(to), v = market.value(to);
    if (!(p > 0) || !(v > 0)) return null;
    var get = Math.max(1, Math.ceil(want - EPS)), cost = Math.ceil(get * p - EPS);
    return { from: GOLD, to: to, give: cost, get: get, gold: cost, loss: -v * get, quote: 'vendor' };
  }

  /** One exchange trade that gets at least `want` units of `to`. Whole units on both sides. */
  function trade(market, from, to, want) {
    if (from === GOLD) return vendorBuy(market, to, want);
    var q = market.quote(from, to);
    if (!q) return null;
    var give = Math.max(1, Math.ceil(want / q.rate - EPS));
    var get = Math.floor(give * q.rate + EPS);
    if (get < want) { give += 1; get = Math.floor(give * q.rate + EPS); }
    if (get > market.cap(from, to) + EPS) return null;      // more than that market takes in one order
    var gold = market.feeSide === 'give' ? market.fee(from) * give : market.fee(to) * get;
    var loss = market.value(from) * give - market.value(to) * get;
    return { from: from, to: to, give: give, get: get, gold: gold, loss: loss, quote: q.kind };
  }

  /** The trades along `path` (source first, target last) that end with at least `want` of the target. */
  function pathTrades(market, path, want) {
    var out = [], w = want;
    for (var i = path.length - 1; i >= 1; i--) {
      var t = trade(market, path[i - 1], path[i], w);
      if (!t) return null;
      out.unshift(t);
      w = t.give;
    }
    return out;
  }

  /** Kept for older callers: source -> target directly, or through one middle currency. */
  function chain(market, source, target, hub, want) {
    return pathTrades(market, hub ? [source, hub, target] : [source, target], want);
  }

  /**
   * The good chains from every currency to `target`, using at most `maxSteps` trades.
   * Works backwards from the target, ignoring whole-unit rounding: per unit of target, a chain needs
   * M units of its first currency and G gold, and it can deliver at most K units of target before one
   * of its markets runs out (order caps). A chain is kept only if no other chain from the same
   * currency needs less of both and can deliver as much. Returns { id: [path, ...] }, each path an
   * array of ids ending at target.
   */
  function findPaths(market, target, maxSteps) {
    var labels = {}, fresh = [{ node: target, G: 0, M: 1, K: Infinity, path: [target] }];
    for (var step = 1; step <= maxSteps && fresh.length; step++) {
      var next = [];
      fresh.forEach(function (L) {
        if (L.node === GOLD) return;                       // gold only ever starts a chain
        market.into(L.node).forEach(function (x) {
          if (x === target || L.path.indexOf(x) >= 0) return;
          var G, M, K = L.K;
          if (x === GOLD) {
            var p = market.vendorPrice(L.node);
            M = L.M * p; G = L.G + M;
          } else {
            var q = market.quote(x, L.node);
            if (!q) return;
            M = L.M / q.rate;
            G = L.G + (market.feeSide === 'give' ? market.fee(x) * M : market.fee(L.node) * L.M);
            K = Math.min(K, market.cap(x, L.node) / L.M);     // this market's cap, in units of target
          }
          var lab = { node: x, G: G, M: M, K: K, path: [x].concat(L.path) };
          if (keep(labels, lab)) next.push(lab);
        });
      });
      fresh = next.filter(function (l) { return labels[l.node].indexOf(l) >= 0; });
    }
    var out = {};
    Object.keys(labels).forEach(function (id) { out[id] = labels[id].map(function (l) { return l.path; }); });
    return out;
  }

  /** Add a chain to its currency's list unless another needs less gold and less currency and can deliver as much. */
  function keep(labels, lab) {
    var list = labels[lab.node] || (labels[lab.node] = []);
    for (var i = 0; i < list.length; i++) {
      var o = list[i];
      if (o.G <= lab.G * (1 + 1e-9) && o.M <= lab.M * (1 + 1e-9) && o.K >= lab.K) return false;
    }
    labels[lab.node] = list = list.filter(function (o) { return !(lab.G <= o.G && lab.M <= o.M && lab.K >= o.K); });
    list.push(lab);
    if (list.length > LABELS) {
      // Too many: keep the cheapest-gold, the least-currency, and an even spread between them.
      list.sort(function (a, b) { return a.G - b.G; });
      var keepIdx = {}, n = list.length;
      for (var k = 0; k < LABELS; k++) keepIdx[Math.round(k * (n - 1) / (LABELS - 1))] = 1;
      labels[lab.node] = list.filter(function (_, j) { return keepIdx[j]; });
    }
    return true;
  }

  function sum(steps, key) { var s = 0; for (var i = 0; i < steps.length; i++) s += steps[i][key]; return s; }

  /**
   * Every useful way to use one source currency: for each chain and each amount, the trades, the source
   * units used, the target units got, gold and loss. Within one amount bucket only the options that no
   * other option beats on both gold and loss are kept.
   */
  function sourceOptions(market, source, have, target, need, unit, paths) {
    var B = Math.ceil(need / unit), buckets = {};
    paths.forEach(function (path) {
      var seen = {};
      for (var y = unit; ; y += unit) {
        var want = Math.min(y, need);
        var steps = pathTrades(market, path, want);
        if (!steps) break;
        var used = steps[0].give;
        if (used > have) break;
        var got = steps[steps.length - 1].get;
        if (!seen[used + '/' + got]) {
          seen[used + '/' + got] = 1;
          var o = { source: source, path: path, steps: steps, used: used, got: got,
                    gold: sum(steps, 'gold'), loss: sum(steps, 'loss') };
          var b = got >= need ? B : Math.min(B, Math.floor(got / unit));
          var list = buckets[b] || (buckets[b] = []);
          if (!list.some(function (p) { return p.gold <= o.gold && p.loss <= o.loss + 1e-12; })) {
            buckets[b] = list.filter(function (p) { return !(o.gold <= p.gold && o.loss <= p.loss + 1e-12); });
            buckets[b].push(o);
          }
        }
        if (got >= need || want >= need) break;
      }
    });
    var out = [];
    Object.keys(buckets).forEach(function (b) { buckets[b].forEach(function (o) { out.push(o); }); });
    return out;
  }

  /**
   * Choose at most one option per source so the target units add up to `need`, at the lowest
   * cost = wGold * gold + wLoss * loss. A grouped knapsack over target units (counted in `unit`s).
   */
  function solve(groups, need, unit, wGold, wLoss) {
    var B = Math.ceil(need / unit);
    var inf = Infinity;
    var dp = new Float64Array(B + 1).fill(inf);
    dp[0] = 0;
    var picks = [];
    for (var g = 0; g < groups.length; g++) {
      var opts = groups[g], ndp = dp.slice();
      var pick = new Int32Array(B + 1).fill(-1), from = new Int32Array(B + 1);
      for (var b = 0; b <= B; b++) {
        if (dp[b] === inf) continue;
        for (var k = 0; k < opts.length; k++) {
          var o = opts[k];
          var nb = o.got >= need ? B : Math.min(B, b + Math.floor(o.got / unit));
          if (nb === b) continue;
          var c = dp[b] + wGold * o.gold + wLoss * o.loss;
          if (c < ndp[nb] - 1e-12) { ndp[nb] = c; pick[nb] = k; from[nb] = b; }
        }
      }
      picks.push({ pick: pick, from: from });
      dp = ndp;
    }
    if (dp[B] === inf) return null;
    var chosen = [], at = B;
    for (var gi = groups.length - 1; gi >= 0; gi--) {
      var p = picks[gi];
      if (p.pick[at] >= 0) { chosen.push(groups[gi][p.pick[at]]); at = p.from[at]; }
    }
    return chosen.reverse();
  }

  /** Turn chosen options into a plan with totals, and check the target really adds up. */
  function toPlan(chosen, ctx) {
    var steps = [];
    chosen.forEach(function (o) { o.steps.forEach(function (s) { steps.push(s); }); });
    // Net change per currency from the trades. The target's gain pays the price; the rest is change.
    var net = {};
    steps.forEach(function (s) {
      net[s.from] = (net[s.from] || 0) - s.give;
      net[s.to] = (net[s.to] || 0) + s.get;
    });
    var spent = {}, leftover = {};
    var extra = ctx.fromHeld + (net[ctx.target] || 0) - ctx.price;
    if (extra > 0) leftover[ctx.target] = extra;
    Object.keys(net).forEach(function (k) {
      if (k === ctx.target || k === GOLD) return;
      if (net[k] < 0) spent[k] = -net[k];
      else if (net[k] > 0) leftover[k] = net[k];
    });
    var vendorGold = 0, longest = 0;
    steps.forEach(function (s) { if (s.from === GOLD) vendorGold += s.gold; });
    chosen.forEach(function (o) { longest = Math.max(longest, o.steps.length); });
    var gold = sum(steps, 'gold') + ctx.itemGold;
    return {
      steps: steps,
      fromHeld: ctx.fromHeld,          // target units paid straight from what you hold
      spent: spent,                    // units of your other currencies the trades use up
      leftover: leftover,              // change you keep (over-buys and unused middle currency)
      gold: gold,                      // all gold: exchange fees, vendor purchases and the item's own fee
      vendorGold: vendorGold,          // of which spent at vendors
      exchangeGold: gold - ctx.itemGold - vendorGold,
      loss: sum(steps, 'loss'),
      trades: steps.length,
      longest: longest,                // most steps in any one chain
      goldShort: ctx.goldHeld >= 0 && gold > ctx.goldHeld ? gold - ctx.goldHeld : 0,
      key: steps.map(function (s) { return s.from + '>' + s.to + ':' + s.give + '/' + s.get; }).sort().join(' ')
    };
  }

  /** Plans no other plan beats on both gold and loss, cheapest gold first. */
  function frontierOf(plans) {
    var uniq = {}, list = [];
    plans.forEach(function (p) { if (p && !uniq[p.key]) { uniq[p.key] = 1; list.push(p); } });
    list.sort(function (a, b) { return a.gold - b.gold || a.loss - b.loss || a.trades - b.trades; });
    var out = [], bestLoss = Infinity;
    list.forEach(function (p) {
      if (p.loss < bestLoss - 1e-9) { out.push(p); bestLoss = p.loss; }
    });
    return out;
  }

  /** The frontier plan closest to "best on both", after scaling gold and loss to 0..1. */
  function middleOf(front) {
    if (front.length < 3) return null;
    var g0 = front[0].gold, g1 = front[front.length - 1].gold;
    var l0 = front[front.length - 1].loss, l1 = front[0].loss;
    var best = null, bestScore = Infinity;
    for (var i = 1; i < front.length - 1; i++) {
      var p = front[i];
      var score = (p.gold - g0) / (g1 - g0 || 1) + (p.loss - l0) / (l1 - l0 || 1);
      if (score < bestScore - 1e-12) { bestScore = score; best = p; }
    }
    return best;
  }

  /**
   * Find the routes.
   *   market:   from makeMarket()
   *   holdings: { id: units you have }
   *   target:   currency the item is priced in;  price: how many units
   *   locked:   { id: true } currencies you never want to spend
   *   maxSteps: most trades (and vendor purchases) in one chain, 1-6 (default 2)
   *   useGold:  true = your gold (goldHeld) may buy vendor currency to trade on (default false)
   *   hubs:     currencies small stacks may be gathered into before the last trade (default exalted, divine, chaos)
   *   goldHeld: your gold, to flag plans you can't afford and to limit vendor purchases (optional)
   *   itemGold: gold the purchase itself costs, added to every plan (optional)
   * Returns { need, fromHeld, plans: { gold, currency, middle }, frontier, shortfall }.
   */
  function plan(input) {
    var market = input.market, holdings = input.holdings || {}, locked = input.locked || {};
    var target = input.target, price = Math.max(0, Math.round(num(input.price) || 0));
    var maxSteps = Math.max(1, Math.min(6, Math.round(num(input.maxSteps) || 2)));
    // A locked currency can still be a middle step: you buy it and sell it on at once, so your own stock is untouched.
    var hubs = input.hubs || DEFAULT_HUBS;
    // A locked target currency stays untouched too: the price is then bought in full through trades.
    var held = locked[target] ? 0 : Math.max(0, Math.floor(num(holdings[target]) || 0));
    var fromHeld = Math.min(held, price);
    var need = price - fromHeld;
    var goldHeld = num(input.goldHeld) >= 0 ? num(input.goldHeld) : -1;
    var ctx = { target: target, price: price, fromHeld: fromHeld,
                itemGold: Math.max(0, num(input.itemGold) || 0), goldHeld: goldHeld };
    var result = { target: target, price: price, fromHeld: fromHeld, need: need,
                   plans: { gold: null, currency: null, middle: null }, frontier: [], shortfall: null };
    if (need === 0) {
      var p0 = toPlan([], ctx);
      result.plans = { gold: p0, currency: p0, middle: null };
      result.frontier = [p0];
      return result;
    }
    var unit = Math.max(1, Math.ceil(need / MAX_STEPS));
    var paths = findPaths(market, target, maxSteps);
    var sources = {};
    Object.keys(holdings).forEach(function (id) {
      var have = Math.floor(num(holdings[id]) || 0);
      if (id !== target && id !== GOLD && have > 0 && !locked[id] && market.value(id) > 0) sources[id] = have;
    });
    if (input.useGold && goldHeld > 0) sources[GOLD] = goldHeld;
    var groups = [];
    Object.keys(sources).forEach(function (id) {
      if (!paths[id]) return;
      var opts = sourceOptions(market, id, sources[id], target, need, unit, paths[id]);
      if (opts.length) groups.push(opts);
    });
    var found = [];
    if (groups.length && solve(groups, need, unit, 0, 1)) {
      found.push(toPlan(solve(groups, need, unit, 1, 1e-7), ctx), toPlan(solve(groups, need, unit, 1e-9, 1), ctx));
      // Sweep the "how much is 1 gold worth in base units" price to collect the plans in between.
      for (var e = -9; e <= 0; e += 0.5) {
        var c = solve(groups, need, unit, Math.pow(10, e), 1);
        if (c) found.push(toPlan(c, ctx));
      }
    }
    // Pooling: first gather one middle currency from several sources, then buy the target with it in
    // a single trade. Needed when no one currency you hold can pay for a unit of the target on its own
    // (a Divine from a pile of small stacks), and sometimes cheaper anyway.
    if (input.pool !== false && maxSteps >= 2) {
      hubs.forEach(function (h) {
        if (h === target) return;
        var last = trade(market, h, target, need);
        if (!last) return;
        var rest = {};
        Object.keys(holdings).forEach(function (id) { if (id !== target) rest[id] = holdings[id]; });
        var sub = plan({ market: market, holdings: rest, target: h, price: last.give, locked: locked, hubs: [],
                         pool: false, maxSteps: maxSteps - 1, useGold: input.useGold, goldHeld: input.goldHeld });
        sub.frontier.forEach(function (sp) {
          var o = { steps: sp.steps.concat([last]) };
          var p = toPlan([o], ctx);
          p.longest = Math.max(sp.longest || 0, 0) + 1;
          found.push(p);
        });
      });
    }
    if (!found.length) {
      result.shortfall = shortfall(market, holdings, locked, target, need);
      return result;
    }
    var front = frontierOf(found);
    result.frontier = front;
    result.plans = { gold: front[0], currency: front[front.length - 1], middle: middleOf(front) };
    return result;
  }

  /** How short you are, roughly: what all your unlocked currency is worth, in units of the target. */
  function shortfall(market, holdings, locked, target, need) {
    var vt = market.value(target), worth = 0;
    Object.keys(holdings).forEach(function (id) {
      if (id === target || locked[id]) return;
      var v = market.value(id);
      if (v > 0) worth += v * (Math.floor(num(holdings[id]) || 0));
    });
    var canGet = vt > 0 ? Math.floor(worth * (1 - market.spread) / vt) : 0;
    return { canGet: Math.min(canGet, need), missing: Math.max(0, need - canGet), target: target };
  }

  /**
   * Turn up to `have` units of `source` (or GOLD) into as much `target` as one chain allows.
   * `goldWorth` is what 1 gold is worth in base units, used to pick between chains (0 = ignore gold).
   * Returns { path, steps, used, got, gold, loss } or null. Used by the advice panel.
   */
  function convert(market, source, have, target, maxSteps, goldWorth) {
    var paths = findPaths(market, target, maxSteps || 2)[source] || [];
    var best = null, w = goldWorth > 0 ? goldWorth : 0;
    paths.forEach(function (path) {
      var steps = pathTrades(market, path, 1);
      if (!steps || steps[0].give > have) return;
      // Grow the amount: double, then binary-search the largest that still fits `have` and the caps.
      var lo = 1, hi = 2;
      for (;;) {
        var s = pathTrades(market, path, hi);
        if (!s || s[0].give > have) break;
        lo = hi; hi *= 2;
        if (hi > 1e9) break;
      }
      while (hi - lo > 1) {
        var mid = Math.floor((lo + hi) / 2), sm = pathTrades(market, path, mid);
        if (sm && sm[0].give <= have) lo = mid; else hi = mid;
      }
      steps = pathTrades(market, path, lo);
      var o = { path: path, steps: steps, used: steps[0].give, got: steps[steps.length - 1].get,
                gold: sum(steps, 'gold'), loss: sum(steps, 'loss') };
      // Value delivered, minus the currency given up, minus the gold at what gold is worth.
      var vt = market.value(target);
      o.score = (vt > 0 ? o.got * vt : o.got) - w * o.gold - (source === GOLD ? 0 : market.value(source) * o.used);
      if (!best || o.score > best.score) best = o;
    });
    return best;
  }

  return {
    GOLD: GOLD,
    makeMarket: makeMarket,
    trade: trade,
    plan: plan,
    convert: convert,
    findPaths: findPaths,
    pathTrades: pathTrades,
    _internal: { chain: chain, sourceOptions: sourceOptions, solve: solve, frontierOf: frontierOf, middleOf: middleOf }
  };
});
