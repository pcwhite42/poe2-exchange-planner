// Tests for src/planner.js. Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const P = require('../src/planner.js');

// Fees from the game's CurrencyExchange table (1.0): gold per unit.
const FEES = { exalted: 120, divine: 800, chaos: 160, annul: 1000, regal: 120, transmute: 50 };
// Values in Exalted Orbs (made-up but launch-week shaped).
const VALUES = { exalted: 1, divine: 350, chaos: 0.5, annul: 12, regal: 0.2, transmute: 0.02 };

const market = (extra = {}) => P.makeMarket({ values: VALUES, fees: FEES, spread: 0.02, ...extra });

test('paying from what you hold needs no trades', () => {
  const r = P.plan({ market: market(), holdings: { exalted: 200 }, target: 'exalted', price: 150 });
  assert.equal(r.need, 0);
  assert.equal(r.plans.gold.trades, 0);
  assert.equal(r.plans.gold.gold, 0);
  assert.deepEqual(r.plans.gold.leftover, {});
});

test('a single trade rounds to whole units and keeps the change', () => {
  const t = P.trade(market(), 'divine', 'exalted', 50);
  assert.equal(t.give, 1);
  assert.equal(t.get, Math.floor(350 * 0.98));
  assert.equal(t.gold, 120 * t.get);            // fee counted per unit received
  const u = P.trade(market(), 'exalted', 'divine', 2);
  assert.equal(u.get, 2);
  assert.equal(u.give, Math.ceil(2 / ((1 / 350) * 0.98) - 1e-9));
});

test('topping up with a small currency beats breaking a Divine, on gold and on value', () => {
  const r = P.plan({ market: market(), holdings: { exalted: 100, divine: 2, chaos: 400 }, target: 'exalted', price: 150 });
  assert.equal(r.fromHeld, 100);
  assert.equal(r.need, 50);
  const g = r.plans.gold;
  assert.deepEqual(Object.keys(g.spent), ['chaos']);
  assert.ok(g.gold < 120 * 300, 'gold plan must not sell a Divine');
  assert.equal(r.plans.currency.key, g.key, 'one route wins both ways here');
  assert.equal(r.frontier.length, 1);
});

test('a real pair quote can make a middle-currency route better on value but worse on gold', () => {
  // Chaos -> Divine directly is a bad deal (1 Div for 800 Chaos, mid is 700).
  // Chaos -> Exalted -> Divine is close to mid, but you pay gold for every Exalted you receive.
  const m = market({ pairs: { 'chaos>divine': 1 / 800, 'chaos>exalted': 0.5, 'exalted>divine': 1 / 351 } });
  const r = P.plan({ market: m, holdings: { chaos: 3000 }, target: 'divine', price: 2 });
  const g = r.plans.gold, c = r.plans.currency;
  assert.equal(g.trades, 1);
  assert.equal(g.steps[0].from, 'chaos');
  assert.equal(g.steps[0].to, 'divine');
  assert.equal(g.gold, 2 * 800);
  assert.equal(c.trades, 2);
  assert.equal(c.steps[0].to, 'exalted');
  assert.ok(c.loss < g.loss - 10, 'the middle-currency route loses clearly less value');
  assert.ok(c.gold > g.gold);
});

test('locked currencies are never spent', () => {
  const r = P.plan({ market: market(), holdings: { divine: 5, chaos: 50 }, locked: { divine: true }, target: 'exalted', price: 100 });
  assert.equal(r.plans.gold, null);
  assert.ok(r.shortfall);
  assert.equal(r.shortfall.target, 'exalted');
  assert.ok(r.shortfall.missing >= 70 && r.shortfall.missing <= 80, 'missing ' + r.shortfall.missing);
});

test('a locked currency can still be a middle step', () => {
  const m = market({ pairs: { 'chaos>divine': 1 / 900, 'chaos>exalted': 0.5, 'exalted>divine': 1 / 351 } });
  const r = P.plan({ market: m, holdings: { chaos: 3000, exalted: 5 }, locked: { exalted: true }, target: 'divine', price: 1 });
  assert.equal(r.plans.currency.steps.length, 2);
  assert.equal(r.plans.currency.spent.exalted, undefined);
});

test('a middle plan appears when there are three or more frontier plans', () => {
  // Three sources with different gold/value trade-offs for the same Divine.
  const m = P.makeMarket({
    values: { exalted: 1, divine: 350, chaos: 0.5, annul: 12 },
    fees: FEES, spread: 0.02,
    pairs: { 'chaos>divine': 1 / 800, 'annul>divine': 1 / 30.5, 'exalted>divine': 1 / 351, 'chaos>exalted': 0.5, 'annul>exalted': 11.9 }
  });
  const r = P.plan({ market: m, holdings: { chaos: 5000, annul: 100 }, target: 'divine', price: 3 });
  assert.ok(r.frontier.length >= 2);
  for (let i = 1; i < r.frontier.length; i++) {
    assert.ok(r.frontier[i].gold >= r.frontier[i - 1].gold);
    assert.ok(r.frontier[i].loss < r.frontier[i - 1].loss);
  }
  if (r.frontier.length >= 3) assert.ok(r.plans.middle);
});

test('fee counted on the paying side when asked', () => {
  const m = market({ feeSide: 'give' });
  const t = P.trade(m, 'exalted', 'divine', 1);
  assert.equal(t.gold, 120 * t.give);
});

test('gold you do not have is flagged', () => {
  const r = P.plan({ market: market(), holdings: { chaos: 1000 }, target: 'divine', price: 1, goldHeld: 100 });
  assert.ok(r.plans.gold.goldShort > 0);
});

test('item purchase gold is added to every plan', () => {
  const r = P.plan({ market: market(), holdings: { divine: 3 }, target: 'divine', price: 2, itemGold: 500 });
  assert.equal(r.plans.gold.gold, 500);
  assert.equal(r.plans.gold.exchangeGold, 0);
});

test('large amounts and many currencies stay fast', () => {
  const values = {}, fees = {}, holdings = {};
  for (let i = 0; i < 30; i++) {
    const id = 'c' + i;
    values[id] = Math.pow(1.4, i - 10);
    fees[id] = 10 + i * 30;
    holdings[id] = 200 + i * 37;
  }
  values.exalted = 1; fees.exalted = 120;
  const m = P.makeMarket({ values, fees, spread: 0.03 });
  const t0 = Date.now();
  const r = P.plan({ market: m, holdings, target: 'exalted', price: 4000, hubs: ['c10', 'c15', 'c20'] });
  const ms = Date.now() - t0;
  assert.ok(r.plans.gold, 'found a plan');
  assert.ok(ms < 3000, 'took ' + ms + ' ms');
});

test('a locked target currency is not used to pay', () => {
  const r = P.plan({ market: market(), holdings: { divine: 3, exalted: 2000 }, locked: { divine: true }, target: 'divine', price: 2 });
  assert.equal(r.fromHeld, 0);
  assert.equal(r.need, 2);
  assert.equal(r.plans.gold.steps[0].from, 'exalted');
});

test('small stacks are pooled into one middle currency to pay for a big orb', () => {
  // 16 Exalted + 40 Chaos (20 Ex) + 600 Regal (120 Ex): none can buy a 150-Exalted Divine alone.
  const m = P.makeMarket({ values: { exalted: 1, divine: 150, chaos: 0.5, regal: 0.2 }, fees: FEES, spread: 0.01 });
  const r = P.plan({ market: m, holdings: { exalted: 16, chaos: 40, regal: 600 }, target: 'divine', price: 1 });
  assert.equal(r.shortfall, null);
  const g = r.plans.gold, last = g.steps[g.steps.length - 1];
  assert.equal(last.from, 'exalted');
  assert.equal(last.to, 'divine');
  assert.equal(last.get, 1);
  assert.ok(g.steps.length >= 2, 'sold something into Exalted first');
  assert.equal(g.spent.exalted !== undefined || g.leftover.exalted !== undefined, true);
});

test('shortfall is measured by what all unlocked currency is worth', () => {
  const m = P.makeMarket({ values: { exalted: 1, divine: 150, chaos: 0.5 }, fees: FEES, spread: 0 });
  const r = P.plan({ market: m, holdings: { exalted: 100, chaos: 100 }, target: 'divine', price: 3 });
  assert.ok(r.shortfall);
  assert.equal(r.shortfall.canGet, 1);
  assert.equal(r.shortfall.missing, 2);
});

/* ---------- chains, vendor gold and order caps ---------- */

const WIS = 'wisdom';
const VAL2 = { exalted: 1, divine: 150, chaos: 6, wisdom: 0.0075, regal: 0.4 };
const FEE2 = { exalted: 120, divine: 800, chaos: 160, wisdom: 1, regal: 120 };
// Only these pairs trade (like the real exchange): wisdom sells for exalted or chaos, regal only for chaos.
const PAIRS2 = { 'wisdom>exalted': 0.0075 * 0.99, 'wisdom>chaos': 0.0075 / 6 * 0.99, 'exalted>divine': (1 / 150) * 0.99,
                 'chaos>divine': (6 / 150) * 0.99, 'chaos>exalted': 6 * 0.99, 'regal>chaos': (0.4 / 6) * 0.99, 'exalted>chaos': (1 / 6) * 0.99 };
const m2 = (extra = {}) => P.makeMarket({ values: VAL2, fees: FEE2, pairs: PAIRS2, derive: false, ...extra });

test('a chain longer than two trades is found when the step limit allows it', () => {
  // Regal only sells for Chaos, and Chaos -> Divine is the only way on: Regal -> Chaos -> Divine is 2 steps.
  const one = P.plan({ market: m2(), holdings: { regal: 1000 }, target: 'divine', price: 1, maxSteps: 1 });
  assert.ok(one.shortfall, 'one step cannot reach a Divine from Regal');
  const two = P.plan({ market: m2(), holdings: { regal: 1000 }, target: 'divine', price: 1, maxSteps: 2 });
  assert.equal(two.plans.gold.steps.map(s => s.from + '>' + s.to).join(' '), 'regal>chaos chaos>divine');
});

test('gold can buy vendor Scrolls of Wisdom and trade them on, within the step limit', () => {
  const vendor = { [WIS]: 25 };
  const r2 = P.plan({ market: m2({ vendor }), holdings: {}, target: 'divine', price: 1, maxSteps: 2, useGold: true, goldHeld: 2e6 });
  assert.ok(r2.shortfall, 'gold -> wisdom -> exalted -> divine needs 3 steps');
  const r3 = P.plan({ market: m2({ vendor }), holdings: {}, target: 'divine', price: 1, maxSteps: 3, useGold: true, goldHeld: 2e6 });
  const g = r3.plans.gold;
  assert.equal(g.steps[0].from, P.GOLD);
  assert.equal(g.steps[0].to, WIS);
  assert.equal(g.steps.length, 3);
  assert.equal(g.vendorGold, g.steps[0].give);
  assert.equal(g.steps[0].give, g.steps[0].get * 25);
  assert.ok(g.loss < 0, 'buying from a vendor adds value instead of losing it');
  assert.equal(g.spent[P.GOLD], undefined, 'gold shows in the gold total, not as currency spent');
  // without permission to use gold there is no route
  const off = P.plan({ market: m2({ vendor }), holdings: {}, target: 'divine', price: 1, maxSteps: 3, useGold: false, goldHeld: 2e6 });
  assert.ok(off.shortfall);
});

test('with gold to spare, the least-currency route leans on gold and the least-gold route on currency', () => {
  const r = P.plan({ market: m2({ vendor: { [WIS]: 25 } }), holdings: { chaos: 60 }, target: 'divine', price: 2,
                     maxSteps: 3, useGold: true, goldHeld: 5e6 });
  assert.equal(r.plans.gold.vendorGold, 0);
  assert.ok(r.plans.currency.vendorGold > 0);
  assert.ok(r.plans.currency.loss < r.plans.gold.loss);
});

test('an order never asks one market for more than its cap, so routes switch market', () => {
  // The Wisdom -> Chaos market takes at most 30 Chaos per order: 2 Divine (50 Chaos) must go through Exalted.
  const m = m2({ vendor: { [WIS]: 25 }, caps: { 'wisdom>chaos': 30 } });
  const r = P.plan({ market: m, holdings: {}, target: 'divine', price: 2, maxSteps: 3, useGold: true, goldHeld: 5e6 });
  r.frontier.forEach(p => p.steps.forEach(s => { if (s.from === WIS && s.to === 'chaos') assert.ok(s.get <= 30); }));
  assert.ok(r.plans.gold, 'still finds a route');
  assert.ok(r.plans.gold.steps.some(s => s.to === 'exalted'), 'through Exalted instead');
});

test('convert turns as much as allowed into the target along the best chain', () => {
  // Only the direct Wisdom -> Exalted market is capped: the uncapped chain through Chaos delivers more.
  const loose = P.convert(m2({ vendor: { [WIS]: 25 }, caps: { 'wisdom>exalted': 500 } }), P.GOLD, 1e7, 'exalted', 3, 0);
  assert.equal(loose.path.join('>'), P.GOLD + '>wisdom>chaos>exalted');
  assert.ok(loose.got > 500);
  // Both capped, the Chaos chain at 100 Exalted: the direct market wins, filled close to its cap.
  const m = m2({ vendor: { [WIS]: 25 }, caps: { 'wisdom>exalted': 500, 'chaos>exalted': 100 } });
  const c = P.convert(m, P.GOLD, 1e7, 'exalted', 3, 0);
  assert.equal(c.path.join('>'), P.GOLD + '>wisdom>exalted');
  assert.ok(c.got <= 500 && c.got >= 495, 'capped near 500, got ' + c.got);
  assert.ok(c.used <= 1e7);
  const small = P.convert(m, 'chaos', 10, 'exalted', 2, 0);
  assert.equal(small.used, 10);
  assert.equal(small.got, Math.floor(10 * 6 * 0.99));
});
