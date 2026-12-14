// Tests for src/tabreader.js against a real currency tab (a crop of a 3840x2160 screenshot, 14 Dec 2026).
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { readPng } from './png.mjs';
const require = createRequire(import.meta.url);
const R = require('../src/tabreader.js');

const here = new URL('.', import.meta.url);
const cur = JSON.parse(readFileSync(new URL('../data/currencies.json', here), 'utf8')).currencies;
const digits = JSON.parse(readFileSync(new URL('../data/digit-shapes.json', here), 'utf8')).digits;
const slots = cur.filter(c => c.tab).map(c => ({ id: c.id, name: c.name, x: c.tab.x, y: c.tab.y, size: c.tab.size }));
// The screenshot crops are personal (someone's own stash), so a shared copy may not have them: skip, don't fail.
const FIX = new URL('./fixtures/currency-tab-2160.png', here);
const OPT = { skip: !existsSync(FIX) && 'needs the screenshot crops in tests/fixtures' };
const img = OPT.skip ? null : readPng(FIX);

// What the screenshot shows (read by eye). Every other slot is empty.
const TRUTH = {
  'Orb of Augmentation': 13, 'Greater Orb of Augmentation': 6, 'Greater Orb of Transmutation': 6, 'Regal Orb': 19,
  'Exalted Orb': 16, 'Chaos Orb': 17, 'Vaal Orb': 1, 'Orb of Alchemy': 6, 'Divine Orb': 2, "Lesser Jeweller's Orb": 14,
  "Greater Jeweller's Orb": 1, "Artificer's Shard": 9, 'Chance Shard': 1, "Armourer's Scrap": 7, "Blacksmith's Whetstone": 13,
  "Arcanist's Etcher": 13, "Gemcutter's Prism": 1, 'Scroll of Wisdom': 579
};

function check(t) {
  const res = R.readTab(img, slots, t, digits);
  const wrong = res.filter(r => r.value !== (TRUTH[slots.find(s => s.id === r.id).name] || 0))
    .map(r => slots.find(s => s.id === r.id).name + ' read ' + r.text);
  assert.deepEqual(wrong, []);
  assert.ok(res.every(r => r.sure >= 0.35), 'nothing flagged for checking');
}

test('finds the tab in a snip of just the stash, knowing the scale from before', OPT, () => {
  const t = R.find(img, slots, { s: 1.35 });
  assert.ok(t.score >= R.MIN_SCORE, 'score ' + t.score);
  assert.ok(Math.abs(t.s - 1.35) < 0.01);
  assert.ok(Math.abs(t.ox - 25) < 6 && Math.abs(t.oy - 29) < 6, JSON.stringify(t));
  check(t);
});

test('finds the tab with no hint about scale', OPT, () => {
  const t = R.find(img, slots, null);
  assert.ok(t.score >= R.MIN_SCORE);
  check(t);
});

test('a picture without the tab is rejected', OPT, () => {
  const w = 900, h = 700, data = Buffer.alloc(w * h * 4);
  let seed = 7;
  for (let i = 0; i < data.length; i += 4) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const v = 20 + (seed % 60);
    data[i] = v; data[i + 1] = v; data[i + 2] = v + 5; data[i + 3] = 255;
  }
  const t = R.find({ width: w, height: h, data }, slots, { s: 0.9 });
  assert.ok(!(t.score >= R.MIN_SCORE), 'score ' + t.score);
});

test('learning a corrected number adds its digit shapes', OPT, () => {
  const t = R.find(img, slots, { s: 1.35 });
  const wis = slots.find(s => s.name === 'Scroll of Wisdom');
  const gl = R.glyphs(img, { x: t.ox + t.s * wis.x, y: t.oy + t.s * wis.y, z: t.s * wis.size });
  assert.equal(gl.length, 3);
  const mine = {};
  assert.equal(R.learn(mine, gl, '579'), true);
  assert.deepEqual(Object.keys(mine).sort(), ['5', '7', '9']);
  assert.equal(R.learn(mine, gl, '57'), false, 'digit count must match');
  // With only these shapes, the same slot reads back right.
  const text = gl.map(g => R.classify(g, mine).digit).join('');
  assert.equal(text, '579');
});
