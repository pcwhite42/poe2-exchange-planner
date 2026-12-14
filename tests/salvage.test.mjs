// Tests for src/salvage.js. Run: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const S = require('../src/salvage.js');
const P = require('../src/planner.js');

// Artificer's Orb worth 1.3 Exalted; it sells for Exalted at 1.287 (1% below fair). Exalted fee 120 gold.
const values = { exalted: 1, artificer: 1.3, alchemy: 1.5, transmute: 0.085, chaos: 6 };
const fees = { exalted: 120, artificer: 1000, alchemy: 200, transmute: 50, chaos: 160 };
const market = P.makeMarket({ values, fees, pairs: { 'artificer>exalted': 1.3 * 0.99 }, derive: false });
const base = { P, market, gives: { id: 'artificer', amount: 0.2 }, items: 50, pay: ['exalted', 'alchemy', 'transmute'] };

test('kept at market value with no gold cost, an item is worth its share of an orb', () => {
  const r = S.breakEven({ ...base, sellTo: null, goldPerItem: 0, goldPerEx: 3600 });
  assert.ok(Math.abs(r.valuePerItem - 0.26) < 1e-9);
  assert.ok(Math.abs(r.netPerItem - 0.26) < 1e-9);
  const ex = r.pay.find(p => p.id === 'exalted'), tr = r.pay.find(p => p.id === 'transmute');
  assert.ok(Math.abs(ex.maxPerItem - 0.26) < 1e-9);
  assert.equal(Math.ceil(ex.itemsPerUnit), 4, 'at least 4 items per Exalted');
  assert.ok(Math.abs(tr.maxPerItem - 0.26 / 0.085) < 1e-9, 'about 3 Transmutation per item');
});

test('selling costs the ratio and the fee, on whole orbs', () => {
  const r = S.breakEven({ ...base, sellTo: 'exalted', goldPerItem: 0, goldPerEx: 3600 });
  // 50 items = 10 orbs -> floor(10 * 1.287) = 12 Exalted, fee 12 * 120 gold
  assert.equal(r.sell.used, 10);
  assert.equal(r.sell.got, 12);
  assert.ok(Math.abs(r.getPerItem - 12 / 50) < 1e-9);
  assert.ok(Math.abs(r.sellGoldPerItem - 12 * 120 / 50) < 1e-9);
  assert.ok(r.netPerItem < r.getPerItem, 'the fee gold counts against it');
});

test('gold is counted at what it buys through Scrolls of Wisdom', () => {
  // 0.26 Exalted per item at 3,600 gold per Exalted: break-even is 936 gold per item.
  const r = S.breakEven({ ...base, sellTo: null, goldPerItem: 500, goldPerEx: 3600 });
  assert.ok(Math.abs(r.maxGold - 936) < 1e-6);
  assert.equal(r.goldWorthIt, true);
  assert.ok(Math.abs(r.netPerItem - (0.26 - 500 / 3600)) < 1e-9);
  const dear = S.breakEven({ ...base, sellTo: null, goldPerItem: 1000, goldPerEx: 3600 });
  assert.equal(dear.goldWorthIt, false);
  assert.ok(dear.netPerItem < 0);
  assert.ok(dear.pay.every(p => p.maxPerItem < 0), 'not worth it at any price');
});

test('an asking price is checked, for one item and the whole batch', () => {
  // 10 items per Exalted = 0.1 Exalted each, worth 0.26: profit 0.16 each
  const r = S.breakEven({ ...base, sellTo: null, goldPerItem: 0, goldPerEx: 3600, price: { amount: 0.1, id: 'exalted' } });
  assert.equal(r.check.worth, true);
  assert.ok(Math.abs(r.check.profitPerItem - 0.16) < 1e-9);
  assert.ok(Math.abs(r.check.total - 8) < 1e-9);
  const dear = S.breakEven({ ...base, sellTo: null, goldPerItem: 0, goldPerEx: 3600, price: { amount: 1, id: 'alchemy' } });
  assert.equal(dear.check.worth, false);
});

test('round prices: whole units per item, or 1 unit for several items', () => {
  const { roundPrice } = S._internal;
  assert.deepEqual(roundPrice(0.26, 'transmute', 0.085), { id: 'transmute', units: 3, perItems: 1, cost: 3 * 0.085 });
  const few = roundPrice(0.26, 'exalted', 1);
  assert.equal(few.units, 1);
  assert.equal(few.perItems, 4, '1 Exalted for 4 items: 0.25 each, just under 0.26');
  assert.equal(roundPrice(0, 'exalted', 1), null);
  assert.equal(roundPrice(1, 'exalted', 1).units, 1, 'exactly 1 is 1, not 1 for 2 items');
});

test('picks the most familiar currency that keeps most of the value', () => {
  const { pickPrice } = S._internal;
  const v = { exalted: 1, chaos: 6, alchemy: 1.5, transmute: 0.085 };
  const order = ['exalted', 'chaos', 'alchemy', 'transmute'];
  // 1.6 Exalted: 1 Exalted keeps only 62%, 1 Alchemy keeps 94%
  assert.equal(pickPrice(1.6, order, id => v[id]).id, 'alchemy');
  // 8.2 Exalted: 8 Exalted
  const p = pickPrice(8.2, order, id => v[id]);
  assert.equal(p.id, 'exalted'); assert.equal(p.units, 8);
  // 0.26 Exalted: only Transmutation fits as whole units
  assert.equal(pickPrice(0.26, order, id => v[id]).id, 'transmute');
  // 0.05 Exalted: nothing fits whole, so 1 Exalted for 20 items
  const tiny = pickPrice(0.05, order, id => v[id]);
  assert.equal(tiny.id, 'exalted'); assert.equal(tiny.perItems, 20);
});

test('quick answer: price, the gold fee it leaves room for, and gold only', () => {
  const q = S.quick({ ...base, sellTo: null, goldPerEx: 3600, quoteIn: ['exalted', 'alchemy', 'transmute'] });
  // worth 0.26 Exalted -> 3 Transmutation (0.255), leaving 0.005 Exalted = 18 gold
  assert.equal(q.price.id, 'transmute'); assert.equal(q.price.units, 3);
  assert.ok(Math.abs(q.goldUnder - 0.005 * 3600) < 1e-6);
  assert.ok(Math.abs(q.goldOnly - 0.26 * 3600) < 1e-6);
  // so little room for gold that it also offers one unit lower: 2 Transmutation leaves 0.09 Exalted = 324 gold
  assert.equal(q.lower.units, 2);
  assert.ok(Math.abs(q.lower.goldUnder - 0.09 * 3600) < 1e-6);
  // a chosen currency is used as asked
  const ex = S.quick({ ...base, sellTo: null, goldPerEx: 3600, quoteIn: 'exalted' });
  assert.equal(ex.price.perItems, 4);
  // the item's own gold cost is ignored: the answer is how much gold it may cost
  const g = S.quick({ ...base, sellTo: null, goldPerEx: 3600, goldPerItem: 5000, quoteIn: 'exalted' });
  assert.ok(Math.abs(g.goldOnly - q.goldOnly) < 1e-9);
});

test('quality and sockets together: both parts count, each sold on its own', () => {
  // armour with 20% quality and 2 sockets: 4 scrap (worth 2 each) and 0.2 Artificer's Orb
  const values2 = { ...values, scrap: 2 }, fees2 = { ...fees, scrap: 300 };
  const m2 = P.makeMarket({ values: values2, fees: fees2, pairs: { 'artificer>exalted': 1.3 * 0.99, 'scrap>exalted': 2 * 0.99 }, derive: false });
  const gives = [{ id: 'scrap', amount: 4 }, { id: 'artificer', amount: 0.2 }];
  const kept = S.breakEven({ P, market: m2, gives, items: 5, sellTo: null, goldPerItem: 0, goldPerEx: 3600, pay: [] });
  assert.ok(Math.abs(kept.valuePerItem - (8 + 0.26)) < 1e-9);
  assert.equal(kept.parts.length, 2);
  const sold = S.breakEven({ P, market: m2, gives, items: 5, sellTo: 'exalted', goldPerItem: 1400, goldPerEx: 3600, pay: [],
                             price: { amount: 3.5, id: 'exalted' } });
  // 20 scrap -> floor(20 * 1.98) = 39 Exalted; 1 Artificer's Orb -> floor(1.287) = 1 Exalted
  assert.equal(sold.parts[0].sell.got, 39);
  assert.equal(sold.parts[1].sell.got, 1);
  assert.ok(Math.abs(sold.getPerItem - 40 / 5) < 1e-9);
  assert.ok(Math.abs(sold.sellGoldPerItem - 40 * 120 / 5) < 1e-9);
  assert.ok(sold.check.worth);
  // one part with no price is left out and reported
  const odd = S.breakEven({ P, market: m2, gives: [{ id: 'scrap', amount: 4 }, { id: 'nope', amount: 1 }], items: 5, sellTo: null, goldPerEx: 3600, pay: [] });
  assert.deepEqual(odd.unpriced, ['nope']);
  assert.ok(Math.abs(odd.valuePerItem - 8) < 1e-9);
});

test('selling into whichever pays most of Divine, Chaos or Exalted, leftovers to the next best', () => {
  // Armourer's Scrap worth 2 Exalted. Exalted pays 1.98 per scrap but costs 120 gold per Exalted;
  // Chaos (worth 6) takes 2.9 scraps; Divine (worth 150) takes 72.
  const v3 = { exalted: 1, chaos: 6, divine: 150, scrap: 2 }, f3 = { exalted: 120, chaos: 160, divine: 800, scrap: 250 };
  const m3 = P.makeMarket({ values: v3, fees: f3, derive: false,
    pairs: { 'scrap>exalted': 1.98, 'scrap>chaos': 1 / 2.9, 'scrap>divine': 1 / 72 } });
  const money = ['divine', 'exalted', 'chaos'];
  // 50 items with 4 scraps each = 200 scraps: 2 Divine take 144, the other 56 make 19 Chaos.
  const r = S.breakEven({ P, market: m3, gives: { id: 'scrap', amount: 4 }, items: 50, sellTo: money, goldPerEx: 3600, pay: [] });
  const pt = r.parts[0];
  assert.deepEqual(pt.options.map(o => o.to), ['divine', 'chaos', 'exalted'], 'best rate first');
  assert.deepEqual(pt.sales.map(s => [s.to, s.c.used, s.c.got]), [['divine', 144, 2], ['chaos', 56, 19]]);
  assert.equal(pt.kept, 0);
  assert.ok(Math.abs(r.getPerItem - (2 * 150 + 19 * 6) / 50) < 1e-9);
  assert.ok(Math.abs(r.sellGoldPerItem - (2 * 800 + 19 * 160) / 50) < 1e-9);
  const ex = S.breakEven({ P, market: m3, gives: { id: 'scrap', amount: 4 }, items: 50, sellTo: 'exalted', goldPerEx: 3600, pay: [] });
  assert.ok(r.netPerItem > ex.netPerItem, 'beats selling everything for Exalted');

  // 1 item: too few scraps for a Divine; 3 go for 1 Chaos, and the odd one is kept rather than sold for 1 Exalted.
  const one = S.breakEven({ P, market: m3, gives: { id: 'scrap', amount: 4 }, items: 1, sellTo: money, goldPerEx: 3600, pay: [] });
  const p1 = one.parts[0];
  assert.deepEqual(p1.sales.map(s => [s.to, s.c.used, s.c.got]), [['chaos', 3, 1]]);
  assert.equal(p1.kept, 1);
  const div = p1.options.find(o => o.to === 'divine');
  assert.equal(div.c, null);
  assert.ok(Math.abs(div.need - 72) < 1e-6, 'about 72 scraps make one Divine');
  assert.ok(Math.abs(one.getPerItem - (6 + 2)) < 1e-9, 'the kept scrap counts at market value');

  // Money is never sold for other money.
  const cash = S.breakEven({ P, market: m3, gives: { id: 'chaos', amount: 1 }, items: 5, sellTo: money, goldPerEx: 3600, pay: [] });
  assert.equal(cash.parts[0].sales.length, 0);
  assert.ok(Math.abs(cash.getPerItem - 6) < 1e-9);
});
