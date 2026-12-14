// Tests for reading the other stash tabs (Abyss, Essence, Ritual, Runes): crops of 3840x2160 screenshots
// from 14 Dec 2026, cut tightly around the slots. The reader has to work out which tab each one is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { readPng } from './png.mjs';
const require = createRequire(import.meta.url);
const R = require('../src/tabreader.js');

const here = new URL('.', import.meta.url);
const data = JSON.parse(readFileSync(new URL('../data/currencies.json', here), 'utf8'));
const digits = JSON.parse(readFileSync(new URL('../data/digit-shapes.json', here), 'utf8')).digits;
const name = Object.fromEntries(data.currencies.map(c => [c.id, c.name]));
const LAYOUTS = data.layouts.map(l => ({ id: l.id, slots: l.slots.filter(s => !s.hide), all: l.slots }));

// What each screenshot shows (read by eye). Every other slot is empty.
const TRUTH = {
  abyss: { 'Gnawed Jawbone': 1, 'Preserved Jawbone': 1, 'Gnawed Rib': 1, 'Gnawed Collarbone': 2 },
  essence: {
    'Essence of the Mind': 1, 'Essence of Electricity': 1, 'Essence of Ruin': 1, 'Essence of the Infinite': 1,
    'Greater Essence of the Body': 4, 'Greater Essence of the Mind': 1, 'Greater Essence of Enhancement': 2,
    'Greater Essence of Abrasion': 2, 'Greater Essence of Ice': 1, 'Greater Essence of Electricity': 2,
    'Greater Essence of Haste': 1, 'Lesser Essence of Enhancement': 1, 'Lesser Essence of Flames': 1,
    'Lesser Essence of Electricity': 1, 'Lesser Essence of the Infinite': 1, 'Greater Essence of Seeking': 1,
    'Greater Essence of Insulation': 1, 'Greater Essence of Grounding': 2, 'Greater Essence of Opulence': 1,
    'Greater Essence of Command': 2
  },
  ritual: { 'Omen of Refreshment': 1 },
  runes: {
    'Lesser Desert Rune': 4, 'Desert Rune': 3, 'Greater Desert Rune': 2, 'Lesser Glacial Rune': 2, 'Greater Glacial Rune': 6,
    'Lesser Storm Rune': 2, 'Storm Rune': 1, 'Greater Body Rune': 1, 'Mind Rune': 2, 'Greater Mind Rune': 2,
    'Greater Rebirth Rune': 1, 'Lesser Inspiration Rune': 1, 'Inspiration Rune': 1, 'Greater Stone Rune': 1,
    'Robust Rune': 1, 'Lesser Adept Rune': 2, 'Resolve Rune': 1
  }
};

test('the game files give a layout for every tab, and every slot is a known item', () => {
  const ids = data.layouts.map(l => l.id);
  for (const id of ['currency', 'abyss', 'breach', 'essence', 'delirium', 'ritual', 'runes', 'soul-cores']) assert.ok(ids.includes(id), id);
  for (const l of data.layouts) {
    assert.ok(l.slots.length > 0, l.id);
    for (const s of l.slots) {
      assert.ok(name[s.id], l.id + ' slot ' + s.id);
      assert.ok(s.w > 0 && s.h > 0);
    }
  }
});

for (const tab of Object.keys(TRUTH)) {
  // The screenshot crops are personal, so a shared copy may not have them: skip, don't fail.
  const OPT = { skip: !existsSync(new URL(`./fixtures/${tab}-tab-2160.png`, here)) && 'needs the screenshot crops in tests/fixtures' };
  test(`recognises the ${tab} tab and reads every number`, OPT, () => {
    const img = readPng(new URL(`./fixtures/${tab}-tab-2160.png`, here));
    const d = R.detect(img, LAYOUTS, { s: 1.35 });
    assert.equal(d.id, tab);
    assert.ok(d.fit.score >= R.MIN_SCORE, 'score ' + d.fit.score);
    assert.ok(d.coverage >= R.MIN_COVERAGE, 'coverage ' + d.coverage);
    const L = LAYOUTS.find(l => l.id === tab);
    const res = R.readTab(img, L.all, d.fit, digits);
    const wrong = res.filter(r => r.value !== (TRUTH[tab][name[r.id]] || 0)).map(r => name[r.id] + ' read ' + r.text);
    assert.deepEqual(wrong, []);
    assert.ok(res.every(r => r.sure >= 0.35), 'nothing flagged for checking');
  });
}

test('another tab is never accepted for this one: too few of its slot frames line up',
     { skip: !existsSync(new URL('./fixtures/runes-tab-2160.png', here)) && 'needs the screenshot crops in tests/fixtures' }, () => {
  const img = readPng(new URL('./fixtures/runes-tab-2160.png', here));
  for (const L of LAYOUTS) {
    if (L.id === 'runes') continue;
    const t = R.find(img, L.slots, { s: 1.35 });
    const ok = t.score >= R.MIN_SCORE && R.coverage(img, L.slots, t) >= R.MIN_COVERAGE;
    assert.ok(!ok, L.id + ' would have been accepted');
  }
});
