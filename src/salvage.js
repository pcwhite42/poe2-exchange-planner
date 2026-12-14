/* POE2 Exchange Planner: is it worth buying items to salvage them?
 *
 * Example: an item with 2 sockets salvages into 2 Artificer's Shards, and 10 shards make an
 * Artificer's Orb, so each item gives 0.2 Artificer's Orb. Buying such items is worth it when what
 * you get beats what you pay, counting:
 *   - the item's price (in any currency) and its gold cost (a vendor's price, or a listing's gold fee),
 *   - if you sell what you salvage: the exchange's ratio and its gold fee, on whole orbs,
 *   - gold at what it could buy instead: by default, what gold buys through vendor Scrolls of Wisdom.
 *
 * breakEven() answers: the most worth paying per item, in each currency or in gold alone, and whether
 * a given asking price is worth it. Values are in Exalted Orbs.
 * quick() gives the short answer per kind of item: "about 2 Orbs of Augmentation each, with a gold fee
 * under 130", picking a price in a familiar currency the way players ask it.
 *
 * Plain JavaScript, no dependencies. window.PoeSalvage in the page; require() in Node.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PoeSalvage = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  function num(x) { var n = +x; return isFinite(n) ? n : NaN; }

  /**
   * input:
   *   P, market      the planner API and a planner market (values, ratios, fees, caps)
   *   gives          { id, amount }, or a list of them: what one item salvages into, e.g. 0.2 Artificer's Orb,
   *                  or 4 Armourer's Scrap and 0.2 Artificer's Orb for armour with 20% quality and 2 sockets
   *   items          how many items you'd buy (selling happens in whole orbs, so batch size matters)
   *   goldPerItem    gold each item costs on top of any currency price (0 if none)
   *   goldPerEx      what gold is worth to you: gold per Exalted (e.g. about 3,600 through vendor Wisdom)
   *   sellTo         currency you'd sell the salvage for, or a list of them to pick whichever pays most for each
   *                  part, or null to keep it (valued at market)
   *   maxSteps       most trades in the selling chain (default 2)
   *   pay            currencies to show break-even prices in
   *   price          optional { amount, id }: an asking price per item to check
   * returns { parts[], unpriced[], valuePerItem, getPerItem, sell, sellGoldPerItem, goldCostEx, netPerItem, maxGold,
   *           pay[], check }. parts: per thing it salvages into, { id, amount, value, getPerItem, goldPerItem, sell,
   *           sales[], options[], kept }. See sellPart() for sales and options.
   */
  function breakEven(input) {
    var P = input.P, m = input.market;
    var items = Math.max(1, Math.round(num(input.items) || 1));
    var goldPerItem = Math.max(0, num(input.goldPerItem) || 0);
    var goldPerEx = num(input.goldPerEx) > 0 ? num(input.goldPerEx) : Infinity;   // Infinity: gold is free
    var unpriced = [], parts = [];
    [].concat(input.gives || []).forEach(function (g) {
      var amount = Math.max(0, num(g && g.amount) || 0);
      if (!(amount > 0)) return;
      var v = m.value(g.id);
      if (!(v > 0)) { unpriced.push(g.id); return; }
      parts.push({ id: g.id, amount: amount, v: v, value: amount * v, getPerItem: amount * v, goldPerItem: 0, sell: null,
                   sales: [], options: [], kept: amount * items });
    });
    if (!parts.length) return null;

    // Selling: run each part of the batch through the planner's best chain (whole orbs, ratios, fees,
    // order caps). What can't make a whole trade is kept at market value.
    var targets = input.sellTo ? [].concat(input.sellTo) : [];
    parts.forEach(function (pt) {
      if (!targets.length || targets.indexOf(pt.id) >= 0) return;     // keeping it, or it's money already
      var s = sellPart(P, m, pt.id, pt.amount * items, targets, input.maxSteps || 2, goldPerEx);
      pt.options = s.options;
      if (!s.sales.length) return;
      pt.sales = s.sales;
      pt.kept = s.kept;
      pt.sell = s.sales[0].c;
      var got = 0, gold = 0;
      s.sales.forEach(function (x) { got += x.c.got * m.value(x.to); gold += x.c.gold; });
      pt.getPerItem = (got + Math.max(0, s.kept) * pt.v) / items;
      pt.goldPerItem = gold / items;
    });
    var valuePerItem = 0, getPerItem = 0, sellGoldPerItem = 0, sell = null;
    parts.forEach(function (pt) {
      valuePerItem += pt.value; getPerItem += pt.getPerItem; sellGoldPerItem += pt.goldPerItem;
      if (!sell && pt.sell) sell = pt.sell;
    });
    var goldCostEx = isFinite(goldPerEx) ? (goldPerItem + sellGoldPerItem) / goldPerEx : 0;
    var netPerItem = getPerItem - goldCostEx;            // what an item is worth to you, before its price
    // Paying only gold: the most gold per item that still breaks even.
    var maxGold = isFinite(goldPerEx) ? Math.max(0, getPerItem * goldPerEx - sellGoldPerItem) : Infinity;

    var pay = (input.pay || []).filter(function (p) { return m.value(p) > 0; }).map(function (p) {
      var max = netPerItem / m.value(p);                 // units of p per item
      return { id: p, maxPerItem: max, itemsPerUnit: max > 0 ? 1 / max : Infinity };
    });

    var check = null;
    if (input.price && num(input.price.amount) >= 0 && m.value(input.price.id) > 0) {
      var cost = num(input.price.amount) * m.value(input.price.id);
      var profit = netPerItem - cost;
      check = { costPerItem: cost, profitPerItem: profit, total: profit * items, worth: profit > 0 };
    }
    return { parts: parts, unpriced: unpriced, valuePerItem: valuePerItem, getPerItem: getPerItem, sell: sell, sellGoldPerItem: sellGoldPerItem,
             goldPerItem: goldPerItem, goldCostEx: goldCostEx, netPerItem: netPerItem, maxGold: maxGold,
             goldWorthIt: goldPerItem <= maxGold, items: items, pay: pay, check: check };
  }

  // A later currency only takes what's left over if it pays at least this share of the best one's rate;
  // otherwise the rest is kept (and counted at market value), as you'd keep 1 odd scrap for the next batch.
  var SECOND_SALE = 0.9;

  /**
   * Sell `amount` of `id` into the best of `targets`. Each target is tried on the whole amount and ranked
   * by what one unit brings after the gold fee (its rate). The best takes as much as it can in whole
   * trades; what's left (say, too few scraps for one more Divine Orb) goes to the next, if it pays nearly
   * as well.
   * returns {
   *   options: per target, on the whole amount: { to, c (the planner's chain, or null: not one whole trade),
   *            rate (Exalted per unit sold, after gold), perUnit (target units per unit sold), need (about how
   *            many units one target unit takes, from the direct ratio) }, best rate first,
   *   sales:   [{ to, c, rate }] in the order sold,
   *   kept:    units left unsold }
   */
  function sellPart(P, m, id, amount, targets, maxSteps, goldPerEx) {
    var gw = isFinite(goldPerEx) ? 1 / goldPerEx : 0;
    var units = Math.floor(amount + 1e-9);
    var tryOn = function (to, n) {
      var c = n >= 1 ? P.convert(m, id, n, to, maxSteps, gw) : null;
      if (!c || !(c.got > 0) || !(c.used > 0)) return null;
      return { to: to, c: c, rate: (c.got * m.value(to) - c.gold * gw) / c.used, perUnit: c.got / c.used };
    };
    var options = targets.filter(function (t) { return t !== id && m.value(t) > 0; }).map(function (t) {
      var o = tryOn(t, units), q = m.quote(id, t);
      return { to: t, c: o ? o.c : null, rate: o ? o.rate : null, perUnit: o ? o.perUnit : null,
               need: q && q.rate > 0 ? 1 / q.rate : null };
    });
    options.sort(function (a, b) {
      if (a.rate === null || b.rate === null) return (a.rate === null) - (b.rate === null);
      return b.rate - a.rate;
    });
    var sales = [], left = amount, first = null;
    var order = options.filter(function (o) { return o.rate !== null; }).map(function (o) { return o.to; });
    for (var i = 0; i < order.length && left >= 1 - 1e-9; i++) {
      var s = tryOn(order[i], Math.floor(left + 1e-9));
      if (!s) continue;
      if (first !== null && s.rate < SECOND_SALE * first) continue;
      if (first === null) first = s.rate;
      sales.push(s);
      left -= s.c.used;
    }
    return { options: options, sales: sales, kept: Math.max(0, left) };
  }

  /**
   * A price people actually ask, at or under `net` Exalted per item, in a currency worth `value` Exalted:
   * whole units per item ("2 Orbs of Augmentation"), or 1 unit for several items when 1 is too much.
   * returns { id, units, perItems, cost (Exalted per item) }, or null when nothing is worth paying.
   */
  function roundPrice(net, id, value) {
    if (!(net > 0) || !(value > 0)) return null;
    var x = net / value;
    if (x >= 1 - 1e-9) { var u = Math.floor(x + 1e-9); return { id: id, units: u, perItems: 1, cost: u * value }; }
    var k = Math.ceil(1 / x - 1e-9);
    return { id: id, units: 1, perItems: k, cost: value / k };
  }

  /**
   * The price that reads most naturally. ids: currencies, most familiar first. Takes the first that fits as
   * 1 to 50 whole units per item while keeping at least 3/4 of the value; else the whole-unit price that
   * keeps the most; else 1 of ids[0] for several items.
   */
  function pickPrice(net, ids, valueOf) {
    var fits = [];
    for (var i = 0; i < ids.length; i++) {
      var p = roundPrice(net, ids[i], valueOf(ids[i]));
      if (!p || p.perItems !== 1 || p.units > 50) continue;
      if (p.cost >= 0.75 * net) return p;
      fits.push(p);
    }
    if (fits.length) return fits.sort(function (a, b) { return b.cost - a.cost; })[0];
    return roundPrice(net, ids[0], valueOf(ids[0]));
  }

  /**
   * The short answer for buying items from players to salvage (or disenchant): to beat putting the same
   * gold into Scrolls of Wisdom, an item may cost about `price`, with a gold fee under `goldUnder`; or, paid
   * in gold only, under `goldOnly`.
   * input: as breakEven (its goldPerItem, price and pay are ignored), plus
   *   quoteIn   one currency id, or a list (most familiar first) to pick the most natural price from
   * returns { r (breakEven at no gold per item), price, goldUnder, goldOnly, lower }, or null if it can't be
   * priced. lower: when the rounded price leaves little room for a gold fee, the price one unit lower and
   * the fee it leaves room for.
   */
  function quick(input) {
    var r = breakEven(Object.assign({}, input, { goldPerItem: 0, price: null, pay: [] }));
    if (!r) return null;
    var m = input.market, ids = [].concat(input.quoteIn || []);
    var valueOf = function (id) { return m.value(id); };
    var gpe = num(input.goldPerEx) > 0 ? num(input.goldPerEx) : Infinity;
    var room = function (cost) { return isFinite(gpe) ? Math.max(0, (r.netPerItem - cost) * gpe) : Infinity; };
    var price = !ids.length ? null : ids.length === 1 ? roundPrice(r.netPerItem, ids[0], valueOf(ids[0])) : pickPrice(r.netPerItem, ids, valueOf);
    var goldUnder = price ? room(price.cost) : 0, lower = null;
    if (price && price.perItems === 1 && price.units >= 2 && isFinite(gpe) && goldUnder < 0.1 * r.maxGold) {
      var c = (price.units - 1) * valueOf(price.id);
      lower = { id: price.id, units: price.units - 1, perItems: 1, cost: c, goldUnder: room(c) };
    }
    return { r: r, price: price, goldUnder: goldUnder, goldOnly: r.maxGold, lower: lower };
  }

  return { breakEven: breakEven, quick: quick, sellPart: sellPart, _internal: { roundPrice: roundPrice, pickPrice: pickPrice } };
});
