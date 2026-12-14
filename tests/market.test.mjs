// Tests for src/market.js. Run: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const M = require('../src/market.js');

const EX = M.EXALTED, DIV = 'div', CH = 'chaos', ODD = 'odd';
// one hour row: [hour, volA, volB, lowRA, lowRB, highRA, highRB, lowStockA, lowStockB, highStockA, highStockB]
const row = (h, va, vb) => [h, va, vb, 1, Math.round(vb / va), 1, Math.round(vb / va), 10, 10, 50, 500];

function prices(pairs) {
  return { hours: [3600 * 10, 3600 * 9], leagues: { L: pairs } };
}

test('values follow the busy pairs and ignore a thin pair at an odd ratio', () => {
  const p = prices([
    [DIV, EX, [row(0, 10000, 1450000), row(1, 9000, 1305000)]],    // 1 Div = 145 Ex
    [CH, DIV, [row(0, 230000, 10000)]],                              // 23 Chaos = 1 Div
    [CH, EX, [row(0, 50000, 315000)]],                               // 1 Chaos = 6.3 Ex
    [ODD, EX, [row(0, 1000, 5000)]],                                 // 1 Odd = 5 Ex
    [ODD, DIV, [row(0, 3, 1)]]                                       // thin pair: 3 Odd = 1 Div (!)
  ]);
  const m = M.build(p, 'L');
  assert.ok(Math.abs(m.values[DIV] - 145) / 145 < 0.03, 'Divine ' + m.values[DIV]);
  assert.ok(Math.abs(m.values[CH] - 6.3) / 6.3 < 0.04, 'Chaos ' + m.values[CH]);
  assert.ok(Math.abs(m.values[ODD] - 5) / 5 < 0.05, 'Odd ' + m.values[ODD]);
});

test('pair rates come from traded volume, minus the trading cost, in both directions', () => {
  const p = prices([[DIV, EX, [row(0, 100, 14500)]]]);
  const m = M.build(p, 'L', { cost: 0.02 });
  assert.ok(Math.abs(m.pairs[DIV + '>' + EX] - 145 * 0.98) < 1e-9);
  assert.ok(Math.abs(m.pairs[EX + '>' + DIV] - (1 / 145) * 0.98) < 1e-12);
  assert.equal(m.info[DIV + '>' + EX].traded, 14500);
});

test('no trade is counted as beating the fitted value, so odd quiet pairs give no fake profit', () => {
  const p = prices([
    [DIV, EX, [row(0, 10000, 1450000)]],      // 1 Div = 145 Ex (busy)
    [ODD, EX, [row(0, 100000, 40000)]],       // 1 Odd = 0.4 Ex (busy)
    [ODD, DIV, [row(0, 1390, 10)]]            // quiet pair: 139 Odd = 1 Div, i.e. Odd worth about 1 Ex here
  ]);
  const m = M.build(p, 'L', { cost: 0 });
  const fair = m.values[ODD] / m.values[DIV];
  assert.ok(m.pairs[ODD + '>' + DIV] <= fair + 1e-12, 'buying Div with Odd is not better than fair');
  assert.ok(Math.abs(m.info[ODD + '>' + DIV].rate - 10 / 1390) < 1e-12, 'the real average is still shown');
});

test('newer hours count more', () => {
  const c = M._internal.combine([[0, 100, 15000], [1, 100, 13000]]);
  // weights 1 and 1/2: (15000 + 6500) / (100 + 50)
  assert.ok(Math.abs(c.rate - 21500 / 150) < 1e-9);
});

test('pairs with no trades are left out', () => {
  const p = prices([[DIV, EX, [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]]], [CH, EX, [row(0, 10, 60)]]]);
  const m = M.build(p, 'L');
  assert.equal(m.pairs[DIV + '>' + EX], undefined);
  assert.equal(m.values[DIV], undefined);
  assert.ok(m.values[CH] > 0);
});

test('unknown league gives an empty market, not an error', () => {
  const m = M.build(prices([]), 'Nope');
  assert.deepEqual(m.pairs, {});
  assert.deepEqual(M.leagues(prices([])), ['L']);
});

test('waiting for a fill prices every traded pair at the fitted value', () => {
  const p = prices([
    [DIV, EX, [row(0, 10000, 1450000)]],
    [CH, DIV, [row(0, 240000, 10000)]],      // Chaos sells for Divine at a poor 24 : 1 here
    [CH, EX, [row(0, 50000, 315000)]]
  ]);
  const now = M.build(p, 'L', { cost: 0.01 }), wait = M.build(p, 'L', { cost: 0, patient: true });
  const fair = wait.values[CH] / wait.values[DIV];
  assert.ok(Math.abs(wait.pairs[CH + '>' + DIV] - fair) < 1e-12);
  assert.ok(wait.pairs[CH + '>' + DIV] > now.pairs[CH + '>' + DIV], 'waiting gets a better ratio');
});

test('pair info says how many units change hands per hour', () => {
  const p = prices([[DIV, EX, [row(0, 100, 14500), row(1, 60, 8700)]]]);
  const m = M.build(p, 'L');
  assert.equal(m.info[DIV + '>' + EX].perHourUnits, (14500 + 8700) / 2);   // Exalted received per hour
  assert.equal(m.info[EX + '>' + DIV].perHourUnits, (100 + 60) / 2);       // Divine received per hour
});

test('hourly values follow each hour on its own, oldest first', () => {
  // history rows: [hour index (0 = newest), volA, volB]; Divine goes 100 -> 120 -> 150 Exalted
  const hist = { hours: [7200 * 3600, 7199 * 3600, 7198 * 3600], leagues: { L: [
    [DIV, EX, [[0, 100, 15000], [1, 100, 12000], [2, 100, 10000]]],
    [CH, EX, [[0, 1000, 6000], [1, 1000, 6000], [2, 1000, 6000]]],
    [CH, DIV, [[0, 250, 10], [1, 200, 10], [2, 1000, 60]]]
  ] } };
  const h = M.hourly(hist, 'L');
  assert.deepEqual(h.hours, [7198 * 3600, 7199 * 3600, 7200 * 3600]);
  const d = h.values[DIV];
  assert.ok(Math.abs(d[0] - 100) < 8 && Math.abs(d[1] - 120) < 8 && Math.abs(d[2] - 150) < 8, d.join(' '));
  assert.ok(h.volume[DIV][2] > 0);
  assert.equal(M.hourly(hist, 'nope'), null);
});
