// Tests for src/forecast.js. Run: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const F = require('../src/forecast.js');
const P = require('../src/planner.js');

// Hour-by-hour values like PoeExchangeMarket.hourly() returns. `fns`: id -> value at hour i.
function hourly(n, fns) {
  const out = { hours: [], values: {}, volume: {} };
  for (let i = 0; i < n; i++) out.hours.push((500000 + i) * 3600);
  for (const id of Object.keys(fns)) {
    out.values[id] = out.hours.map((_, i) => fns[id](i));
    out.volume[id] = out.hours.map(() => 1000);
  }
  return out;
}
// Repeatable noise in -1..1
const noise = (i, seed) => Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453 % 1;

test('a steady trend is picked up, and fades in the forecast', () => {
  const h = hourly(80, { div: i => 100 * Math.exp(0.01 * i) });           // +1% an hour
  const o = F.outlook(h, 'div', { alpha: 0.5, beta: 0.15, damp: 0.95 });
  assert.ok(Math.abs(o.perDay - (Math.exp(0.24) - 1)) < 0.02, 'last 24 hours ' + o.perDay);
  assert.ok(o.h24.change > 0.05 && o.h24.change < Math.exp(0.24) - 1, 'fades: ' + o.h24.change);
  assert.ok(o.h72.change > o.h24.change);
  assert.ok(o.h72.lo < o.h72.mean && o.h72.mean < o.h72.hi);
  assert.ok(o.record.n > 10 && o.record.skill > 0.3, 'beats "no change" on a clean trend: ' + o.record.skill);
});

test('the price now follows the latest hours, even when a rise has just stalled', () => {
  // Rises 2% an hour for 60 hours, then falls 2% an hour: a trend line would still say it's rising.
  const h = hourly(70, { c: i => i < 60 ? 2 * Math.exp(0.02 * i) : 2 * Math.exp(1.2 - 0.02 * (i - 60)) });
  const o = F.outlook(h, 'c', { alpha: 0.8, beta: 0.05, damp: 0.98 });
  assert.ok(Math.abs(o.now / o.last - 1) < 0.03, 'now ' + o.now + ' vs last hour ' + o.last);
});

test('a flat, noisy currency gets a small forecast with a range around today', () => {
  const h = hourly(80, { chaos: i => 6 * Math.exp(0.03 * noise(i, 1)) });
  const o = F.outlook(h, 'chaos');
  assert.ok(Math.abs(o.h72.change) < 0.06, 'change ' + o.h72.change);
  assert.ok(o.h72.lo < o.now && o.now < o.h72.hi);
});

test('settings are picked from how the league behaved', () => {
  const steady = hourly(90, { a: i => 10 * Math.exp(0.01 * i), b: i => 3 * Math.exp(0.008 * i) });
  const s = F.choose(steady, ['a', 'b']);
  assert.equal(s.damp, 0.98, 'steady trends: the slowest fade');
  assert.ok(s.skill > 0.5);
  // Prices that swing up and down over a day and a half: trends reverse, so the most cautious settings win,
  // and the forecast doesn't beat "no change" (the page then calls them weak hints).
  const swings = hourly(120, { a: i => 10 * Math.exp(0.3 * Math.sin(2 * Math.PI * i / 36)) });
  const w = F.choose(swings, ['a']);
  assert.equal(w.damp, 0.9);
  assert.ok(w.skill < 0.1);
});

test('a jumpy currency gets a wider range than a calm one', () => {
  const h = hourly(90, { calm: i => 5 * Math.exp(0.005 * i + 0.01 * noise(i, 2)), wild: i => 5 * Math.exp(0.005 * i + 0.25 * noise(i, 3)) });
  const prm = F.choose(h, ['calm', 'wild']);
  const calm = F.outlook(h, 'calm', prm), wild = F.outlook(h, 'wild', prm);
  assert.ok(wild.h24.hi / wild.h24.lo > 3 * (calm.h24.hi / calm.h24.lo - 1) + 1, 'wild ' + wild.h24.hi / wild.h24.lo + ' calm ' + calm.h24.hi / calm.h24.lo);
});

test('chance of coming out ahead', () => {
  assert.ok(Math.abs(F.chanceAbove(0, 1) - 0.5) < 1e-6);
  assert.ok(Math.abs(F.chanceAbove(1.2816, 1) - 0.9) < 0.001);
  assert.ok(F.chanceAbove(-2, 1) < 0.03);
});

test('tips: spare gold goes where it buys the most expected value, and a falling currency is swapped', () => {
  const h = hourly(80, {
    divine: i => 100 * Math.exp(0.008 * i),          // rising against Exalted
    chaos: i => 8 * Math.exp(-0.006 * i)             // falling
  });
  const outlooks = { divine: F.outlook(h, 'divine'), chaos: F.outlook(h, 'chaos') };
  const values = { exalted: 1, divine: outlooks.divine.now, chaos: outlooks.chaos.now, wisdom: 0.0075 };
  const fees = { exalted: 120, divine: 800, chaos: 160, wisdom: 1 };
  const pairs = {};
  for (const [a, b] of [['wisdom', 'exalted'], ['chaos', 'exalted'], ['exalted', 'divine'], ['chaos', 'divine'], ['divine', 'exalted'], ['exalted', 'chaos']])
    pairs[a + '>' + b] = values[a] / values[b] * 0.99;
  const market = P.makeMarket({ values, fees, pairs, derive: false, vendor: { wisdom: 25 } });
  const adv = F.advise({ P, market, outlooks, holdings: { chaos: 3000 }, goldHeld: 2e6, goldKeep: 1e5, maxSteps: 3,
                         majors: ['divine', 'exalted', 'chaos'], exalted: 'exalted' });
  assert.ok(adv.goldWorth > 0, 'gold has a worth through the vendor');
  assert.equal(adv.gold.to, 'divine');
  assert.ok(adv.gold.route.gold <= 2e6 - 1e5, 'keeps the gold you asked to keep');
  assert.equal(adv.swaps.length, 1);
  assert.equal(adv.swaps[0].from, 'chaos');
  assert.equal(adv.swaps[0].to, 'divine');
  assert.ok(adv.swaps[0].gain > 0 && adv.swaps[0].chance >= 0.65);
  // Nothing held that is expected to fall: no swap.
  const none = F.advise({ P, market, outlooks, holdings: { divine: 10 }, goldHeld: 0, maxSteps: 3,
                          majors: ['divine', 'exalted', 'chaos'], exalted: 'exalted' });
  assert.equal(none.swaps.length, 0);
  assert.equal(none.gold, null);
});

test('forecasts too jumpy to mean anything are flagged', () => {
  const f = (lo, hi, change) => ({ h72: { lo, hi, change } });
  assert.equal(F.usable(f(100, 150, 0.2)), true, 'a busy currency');
  assert.equal(F.usable(f(1, 5.9, 0.5)), true);
  assert.equal(F.usable(f(1, 56, 0.06)), false, 'range too wide');
  assert.equal(F.usable(f(10, 30, 373)), false, '+37,300% in 3 days');
  assert.equal(F.usable(f(10, 30, -0.8)), false, 'falls to a fifth');
  assert.equal(F.usable(null), false);
});
