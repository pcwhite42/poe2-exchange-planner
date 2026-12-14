/* POE2 Exchange Planner: read stack counts from a screenshot of a stash tab (currency, essence, runes...).
 *
 * You take the screenshot yourself (PrtScn or Win+Shift+S) and paste or open it in the page. This file
 * only looks at the pixels you give it. It never captures the screen, and nothing leaves the page.
 *
 * Steps:
 *  1. find the tab: the game's own layout (data/currencies.json, "tab") says where each slot sits, in
 *     layout units. On screen a slot is at  screen = offset + scale * layout.  The stash opens at the
 *     left of the screen and the interface scales with screen height (about height / 1600 pixels per
 *     unit), which gives a first guess. Then a search nudges scale and offset until the slot borders
 *     line up with edges in the picture.
 *  2. read each slot's number: the count is drawn in white, top-left of the slot. Bright, grey-white
 *     pixels there are cut into separate digits, and each digit is matched against known digit shapes.
 *  3. learn: when you correct a number, its digit shapes are added, so the next read is better.
 * detect() does step 1 for several tabs' layouts and keeps the one whose slots line up best, so you
 * don't have to say which tab a screenshot shows.
 *
 * Images are plain objects { width, height, data } with RGBA bytes, like canvas ImageData.
 * In the page it attaches window.PoeTabReader; in Node, require() returns the same object.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PoeTabReader = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var GW = 10, GH = 16;           // every digit is resized to this grid before matching
  var TEXT = 78;                  // the count's font is sized for a 78-unit slot, whatever the slot's size

  /** A slot's width and height in picture pixels, and the size its frame is drawn for (at most 78 units). */
  function box(sl, s) {
    var w = s * (sl.w || sl.size), h = s * (sl.h || sl.size);
    return { w: w, h: h, base: Math.min(w, h, s * TEXT) };
  }

  /** The box around all slots, in layout units: [left, top, right, bottom]. */
  function bounds(slots) {
    var b = [Infinity, Infinity, 0, 0];
    slots.forEach(function (sl) {
      b[0] = Math.min(b[0], sl.x); b[1] = Math.min(b[1], sl.y);
      b[2] = Math.max(b[2], sl.x + (sl.w || sl.size)); b[3] = Math.max(b[3], sl.y + (sl.h || sl.size));
    });
    return b;
  }

  /* ---------- finding the tab ---------- */

  /** Grey levels, shrunk by a whole factor f (average of f x f blocks). Kept per picture while it's in use. */
  var grays = typeof WeakMap === 'function' ? new WeakMap() : null;
  function shrinkGray(img, f) {
    var memo = grays && grays.get(img);
    if (memo && memo[f]) return memo[f];
    var G = shrinkGrayRaw(img, f);
    if (grays) { if (!memo) grays.set(img, memo = {}); memo[f] = G; }
    return G;
  }
  function shrinkGrayRaw(img, f) {
    var w = Math.floor(img.width / f), h = Math.floor(img.height / f), out = new Float32Array(w * h), d = img.data;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var s = 0;
        for (var yy = 0; yy < f; yy++) {
          var row = ((y * f + yy) * img.width + x * f) * 4;
          for (var xx = 0; xx < f; xx++) {
            var i = row + xx * 4;
            s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          }
        }
        out[y * w + x] = s / (f * f);
      }
    }
    return { w: w, h: h, g: out };
  }

  var MIN_SCORE = 10;             // below this, the tab isn't in the picture (true fits score about 15)
  var MIN_COVERAGE = 0.9;         // detect(): the right tab shows ~100% of its slot frames, others at most ~85%

  /** Every k-th slot: enough for the quick passes of the search. */
  function some(slots, k) { return slots.filter(function (_, i) { return i % k === 0; }); }

  /**
   * Quick fit score for one scale and offset (in the pixels of G). Every slot is a dark square inside a
   * thin frame, on a lighter panel. So: brightness just outside each square (panel and frames) minus
   * brightness just inside it (the dark slot background, before the icon starts), at `per` points per
   * side. Values are capped at 60 so white digits and bright icons don't dominate.
   */
  function quickScore(G, slots, s, ox, oy, per) {
    var w = G.w, h = G.h, g = G.g, out = 0, ins = 0, n = 0;
    for (var k = 0; k < slots.length; k++) {
      var sl = slots[k], x0 = ox + s * sl.x, y0 = oy + s * sl.y, bx = box(sl, s), zw = bx.w, zh = bx.h;
      var a = bx.base * 0.08, b = bx.base * 0.07;           // 8% inside, 7% outside
      for (var t = 1; t <= per; t++) {
        var c = zw * t / (per + 1), e = zh * t / (per + 1);
        var pin = [x0 + c, y0 + a, x0 + c, y0 + zh - a, x0 + a, y0 + e, x0 + zw - a, y0 + e];
        var pout = [x0 + c, y0 - b, x0 + c, y0 + zh + b, x0 - b, y0 + e, x0 + zw + b, y0 + e];
        for (var p = 0; p < 8; p += 2) {
          var qx = Math.round(pout[p]), qy = Math.round(pout[p + 1]);
          if (qx < 0 || qy < 0 || qx >= w || qy >= h) return -Infinity;
          out += Math.min(60, g[qy * w + qx]);
          ins += Math.min(60, g[Math.round(pin[p + 1]) * w + Math.round(pin[p])]);
          n++;
        }
      }
    }
    return (out - ins) / n;
  }

  /** Grey level between pixels (bilinear), capped at 60; NaN outside the picture. */
  function at(G, x, y) {
    var x0 = Math.floor(x), y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 + 1 >= G.w || y0 + 1 >= G.h) return NaN;
    var fx = x - x0, fy = y - y0, w = G.w, g = G.g, i = y0 * w + x0;
    return Math.min(60, g[i]) * (1 - fx) * (1 - fy) + Math.min(60, g[i + 1]) * fx * (1 - fy) +
           Math.min(60, g[i + w]) * (1 - fx) * fy + Math.min(60, g[i + w + 1]) * fx * fy;
  }

  /**
   * Steady fit score: like quickScore but averaged over bands (6, 9 and 12% inside; 5, 8 and 11%
   * outside) at 11 points per side, between pixels. It has a flat top a few pixels wide instead of
   * jittery spikes, so the middle of that top is a reliable answer.
   */
  function bandScore(G, slots, s, ox, oy) {
    var out = 0, ins = 0, n = 0, depths = [0.06, 0.09, 0.12];
    for (var k = 0; k < slots.length; k++) {
      var sl = slots[k], x0 = ox + s * sl.x, y0 = oy + s * sl.y, bx = box(sl, s), zw = bx.w, zh = bx.h;
      for (var t = 1; t < 12; t++) {
        var c = zw * t / 12, e = zh * t / 12;
        for (var d = 0; d < 3; d++) {
          var a = bx.base * depths[d], b = bx.base * (depths[d] - 0.01);
          var v = [at(G, x0 + c, y0 - b), at(G, x0 + c, y0 + a), at(G, x0 + c, y0 + zh + b), at(G, x0 + c, y0 + zh - a),
                   at(G, x0 - b, y0 + e), at(G, x0 + a, y0 + e), at(G, x0 + zw + b, y0 + e), at(G, x0 + zw - a, y0 + e)];
          for (var p = 0; p < 8; p += 2) {
            if (isNaN(v[p]) || isNaN(v[p + 1])) return -Infinity;
            out += v[p]; ins += v[p + 1]; n++;
          }
        }
      }
    }
    return (out - ins) / n;
  }

  /** Final position at full size: the middle of the flat top of bandScore within 10 pixels of c. */
  function settle(G, slots, c) {
    var best = { score: -Infinity };
    [0.995, 1, 1.005].forEach(function (sm) {
      var s = c.s * sm, grid = [], top = -Infinity;
      for (var dy = -10; dy <= 10; dy++) for (var dx = -10; dx <= 10; dx++) {
        var v = bandScore(G, slots, s, c.ox + dx, c.oy + dy);
        grid.push([dx, dy, v]);
        if (v > top) top = v;
      }
      if (!(top > best.score)) return;
      var sx = 0, sy = 0, n = 0, cut = top - Math.max(0.3, Math.abs(top) * 0.03);
      grid.forEach(function (g) { if (g[2] >= cut) { sx += g[0]; sy += g[1]; n++; } });
      best = { score: top, s: s, ox: c.ox + sx / n, oy: c.oy + sy / n };
    });
    best.score = bandScore(G, slots, best.s, best.ox, best.oy);
    return best;
  }

  /** Where the tab sits on a full-screen screenshot: the stash opens at the left, sized by screen height. */
  function fullScreenGuess(img) { return { s: img.height / 1600, ox: 22.2 * img.height / 1600, oy: 235.6 * img.height / 1600 }; }
  function isFullScreen(img) { return img.width / img.height >= 1.7 && img.height >= 900; }

  /**
   * Find scale and offset of the tab in the picture.
   *   slots: [{ x, y, size }] in layout units (currency slots from the game's layout)
   *   guess: optional { s, ox, oy } in picture pixels; default from the picture's height, which is
   *          right for a full-screen screenshot.
   * Returns { s, ox, oy, score } in picture pixels. score >= MIN_SCORE means the tab was found.
   */
  function align(img, slots, guess, radius, rough) {
    var g0 = guess || fullScreenGuess(img);
    var f = Math.max(1, Math.floor(g0.s / 0.5));          // work at about half a pixel per layout unit
    var G = shrinkGray(img, f), few = some(slots, 2);
    var best = { score: -Infinity }, range = Math.round((radius || 60) / f) + 2;     // 60 picture pixels each way
    for (var sm = 0.96; sm <= 1.0401; sm += 0.01) {
      var s = g0.s * sm / f;
      for (var dy = -range; dy <= range; dy++) {
        for (var dx = -range; dx <= range; dx++) {
          var sc = quickScore(G, few, s, g0.ox / f + dx, g0.oy / f + dy, 4);
          if (sc > best.score) best = { score: sc, s: s, ox: g0.ox / f + dx, oy: g0.oy / f + dy };
        }
      }
    }
    if (best.score === -Infinity) return best;
    if (rough) return { score: best.score, s: best.s * f, ox: best.ox * f, oy: best.oy * f };   // quick score, not final
    return settle(f > 1 ? shrinkGray(img, 1) : G, slots, { s: best.s * f, ox: best.ox * f, oy: best.oy * f });
  }

  /**
   * Find the tab anywhere in the picture, also in snips that aren't the full screen (where the first
   * guess from the picture's height is wrong). For those it tries each likely scale: the one remembered
   * from your last screenshot if given, else the usual ones for 2160, 1440 and 1080 pixel tall screens,
   * scanning every position at a coarse size, then fine-tunes the best with align().
   */
  function find(img, slots, hint) {
    var best = { score: -Infinity };
    if (isFullScreen(img)) {
      best = align(img, slots);
      if (best.score >= MIN_SCORE) return best;
    }
    return refine(img, slots, scan(img, slots, hint), best);
  }

  /**
   * Coarse search over every position, at each likely scale: the one remembered from your last
   * screenshot if given, else the usual ones for 2160, 1440 and 1080 pixel tall screens. Returns the
   * best few distinct spots, best first: { score, s, ox, oy, f } (f: how coarse, in picture pixels).
   */
  function scan(img, slots, hint) {
    var scales = hint && hint.s ? [hint.s] : [2160 / 1600, 1440 / 1600, 1080 / 1600];
    var few = some(slots, 3), cands = [], floor = -Infinity, bx = bounds(slots);
    function keep(c) {                       // the 60 best spots so far
      cands.push(c);
      if (cands.length > 120) { cands.sort(function (a, b) { return b.score - a.score; }); cands.length = 60; floor = cands[59].score; }
    }
    scales.forEach(function (s) {
      var f = Math.max(1, Math.floor(s / 0.3));
      // Every slot must be in the picture (give or take 4%): the tab's empty corners needn't be.
      var G = shrinkGray(img, f), ss = s / f, tw = ss * (bx[2] - bx[0]), th = ss * (bx[3] - bx[1]);
      for (var oy = -ss * bx[1] - 0.04 * th; oy <= G.h - ss * bx[3] + 0.04 * th; oy += 1) {
        for (var ox = -ss * bx[0] - 0.04 * tw; ox <= G.w - ss * bx[2] + 0.04 * tw; ox += 1) {
          var sc = quickScore(G, few, ss, ox, oy, 3);
          if (sc > floor) keep({ score: sc, s: s, ox: ox * f, oy: oy * f, f: f });
        }
      }
    });
    // The quick pass can prefer a spot shifted by a whole slot, so keep the best few distinct spots.
    cands.sort(function (a, b) { return b.score - a.score; });
    var tops = [];
    for (var i = 0; i < cands.length && tops.length < 4; i++) {
      var c = cands[i];
      if (tops.some(function (t) { return Math.abs(t.ox - c.ox) < 30 * c.s && Math.abs(t.oy - c.oy) < 30 * c.s; })) continue;
      tops.push(c);
    }
    return tops;
  }

  /**
   * Fine-tune each coarse spot (within a few coarse steps) and keep whichever fits best in the end.
   * rough: skip the final pixel-exact step (its score is then a quick score, only for comparing).
   */
  function refine(img, slots, tops, best, rough) {
    best = best || { score: -Infinity };
    var pick = null;
    tops.forEach(function (c) {
      var t = align(img, slots, c, 3 * c.f + 4, true);
      if (!pick || t.score > pick.score) pick = t;
    });
    if (!pick || pick.score === -Infinity) return best;
    if (rough) return pick;
    var t = settle(shrinkGray(img, 1), slots, pick);
    return t.score > best.score ? t : best;
  }

  /**
   * Which tab is this? layouts: [{ id, slots }] where slots are the ones to fit by (frames the game always
   * draws). Fits each and keeps the best. A page whose slots are mostly a subset of another's can score
   * as well as the right one, so among near-ties (within 4%) the layout with more slots wins.
   * hint: { s } remembered from an earlier screenshot, to skip trying other screen sizes.
   * Returns { id, fit: { s, ox, oy, score }, scores: { id: score } }; fit.score < MIN_SCORE: none found.
   */
  function detect(img, layouts, hint) {
    // First a cheap look at every layout, then the full fit only for the three that looked best.
    var full = isFullScreen(img);
    var res = layouts.map(function (L) {
      var tops = full ? [] : scan(img, L.slots, hint);
      var quick = full ? quickAt(img, L.slots, fullScreenGuess(img)) : tops.length ? tops[0].score : -Infinity;
      return { id: L.id, n: L.slots.length, slots: L.slots, tops: tops, quick: quick, fit: { score: -Infinity } };
    });
    res.slice().sort(function (a, b) { return b.quick - a.quick; }).slice(0, 3).forEach(function (r) {
      if (full) {
        var g = align(img, r.slots, null, 60, true);
        r.fit = g.score >= MIN_SCORE * 0.8 ? g : refine(img, r.slots, scan(img, r.slots, hint), null, true);
      } else r.fit = refine(img, r.slots, r.tops, null, true);
    });
    var top = Math.max.apply(null, res.map(function (r) { return r.fit.score; }));
    var near = res.filter(function (r) { return r.fit.score >= top - Math.max(0.5, Math.abs(top) * 0.04); });
    near.sort(function (a, b) { return b.n - a.n || b.fit.score - a.fit.score; });
    var scores = {};
    res.forEach(function (r) { scores[r.id] = r.fit.score; });
    var win = near[0];
    var fit = win.fit.score === -Infinity ? win.fit : settle(shrinkGray(img, 1), win.slots, win.fit);
    return { id: win.id, fit: fit, scores: scores, coverage: coverage(img, win.slots, fit) };
  }

  /**
   * Share of slots whose own frame shows up at this fit (its own score at least `min`). The right tab
   * has nearly all of them; another tab that happens to share some slot positions doesn't.
   */
  function coverage(img, slots, t, min) {
    if (!slots.length || !(t.score > -Infinity)) return 0;
    var G = shrinkGray(img, 1), hit = 0;
    slots.forEach(function (sl) { if (bandScore(G, [sl], t.s, t.ox, t.oy) >= (min || 4)) hit++; });
    return hit / slots.length;
  }

  /** Best quick score near a guess (within about 60 pixels, same scale): enough to rank layouts. */
  function quickAt(img, slots, g0) {
    var f = Math.max(1, Math.floor(g0.s / 0.3)), G = shrinkGray(img, f), few = some(slots, 3), best = -Infinity;
    for (var dy = -16; dy <= 16; dy++) for (var dx = -16; dx <= 16; dx++) {
      var sc = quickScore(G, few, g0.s / f, g0.ox / f + dx, g0.oy / f + dy, 3);
      if (sc > best) best = sc;
    }
    return best;
  }

  /** The fit score at a known scale and offset, e.g. last time's, to skip the search when it still fits. */
  function score(img, slots, t) {
    return bandScore(shrinkGray(img, 1), slots, t.s, t.ox, t.oy);
  }

  /* ---------- reading one slot's number ---------- */

  /** Brightness of a nearly grey pixel, or -1 for coloured ones (the count is drawn in grey-white). */
  function greyLevel(d, i) {
    var r = d[i], g = d[i + 1], b = d[i + 2];
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    return mx - mn <= 45 ? mn : -1;
  }

  /**
   * Cut the white text in the slot's top-left corner into digit shapes.
   * rect: { x, y, z } slot top-left and size, in picture pixels.
   */
  function glyphs(img, rect) {
    var x0 = Math.round(rect.x + rect.z * 0.03), x1 = Math.round(rect.x + rect.z * 0.75);
    var y0 = Math.round(rect.y + rect.z * 0.02), y1 = Math.round(rect.y + rect.z * 0.42);
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(img.width, x1); y1 = Math.min(img.height, y1);
    var w = x1 - x0, h = y1 - y0;
    if (w <= 2 || h <= 2) return [];
    var mask = new Uint8Array(w * h), d = img.data, lv = new Int16Array(w * h), top = 0;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var l = greyLevel(d, ((y0 + y) * img.width + x0 + x) * 4);
      lv[y * w + x] = l;
      if (l > top) top = l;
    }
    // The digits are the brightest grey here. A smaller or blurrier picture dims their thin strokes,
    // so the cut-off follows the brightest grey in this corner instead of a fixed level.
    if (top < 150) return [];
    var cut = Math.max(120, top * 0.74);
    for (var m = 0; m < w * h; m++) if (lv[m] >= cut) mask[m] = 1;
    // Connected pieces (8-neighbour flood fill).
    var label = new Int32Array(w * h), pieces = [], stack = [];
    for (var start = 0; start < w * h; start++) {
      if (!mask[start] || label[start]) continue;
      var id = pieces.length + 1, p = { minX: w, minY: h, maxX: 0, maxY: 0, n: 0, id: id };
      label[start] = id; stack.push(start);
      while (stack.length) {
        var q = stack.pop(), qx = q % w, qy = (q - qx) / w;
        p.n++;
        if (qx < p.minX) p.minX = qx; if (qx > p.maxX) p.maxX = qx;
        if (qy < p.minY) p.minY = qy; if (qy > p.maxY) p.maxY = qy;
        for (var oy = -1; oy <= 1; oy++) for (var ox = -1; ox <= 1; ox++) {
          var nx = qx + ox, ny = qy + oy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          var ni = ny * w + nx;
          if (mask[ni] && !label[ni]) { label[ni] = id; stack.push(ni); }
        }
      }
      pieces.push(p);
    }
    // Digits are about a fifth of the slot tall and start near its top.
    var minH = rect.z * 0.13, maxH = rect.z * 0.34;
    var keep = pieces.filter(function (p) {
      var ph = p.maxY - p.minY + 1, pw = p.maxX - p.minX + 1;
      return ph >= minH && ph <= maxH && pw <= ph * 1.2 && p.minY <= rect.z * 0.2 && p.n >= ph;
    });
    if (!keep.length) return [];
    // The count starts at the slot's left edge. Take the leftmost piece there as the first digit,
    // then the pieces to its right whose top and bottom line up with it, stopping at a big gap
    // (anything further right is part of the icon).
    keep.sort(function (a, b) { return a.minX - b.minX; });
    var first = keep[0];
    if (first.minX > rect.z * 0.3) return [];
    var lineH = first.maxY - first.minY + 1;
    var line = [first];
    for (var k = 1; k < keep.length; k++) {
      var p = keep[k], prev = line[line.length - 1];
      if (p.minX - prev.maxX > lineH * 0.6) break;
      if (Math.abs(p.minY - first.minY) > lineH * 0.3 || Math.abs(p.maxY - first.maxY) > lineH * 0.3) continue;
      line.push(p);
    }
    return line.map(function (p) { return normalise(label, w, p); });
  }

  /** One piece, cut out and resized to GW x GH (share of lit pixels in each cell). */
  function normalise(label, w, p) {
    var pw = p.maxX - p.minX + 1, ph = p.maxY - p.minY + 1, v = new Float32Array(GW * GH);
    for (var gy = 0; gy < GH; gy++) {
      for (var gx = 0; gx < GW; gx++) {
        var ax = p.minX + gx * pw / GW, bx = p.minX + (gx + 1) * pw / GW;
        var ay = p.minY + gy * ph / GH, by = p.minY + (gy + 1) * ph / GH;
        var lit = 0, all = 0;
        for (var y = Math.floor(ay); y < Math.ceil(by); y++) for (var x = Math.floor(ax); x < Math.ceil(bx); x++) {
          all++;
          if (label[y * w + x] === p.id) lit++;
        }
        v[gy * GW + gx] = all ? lit / all : 0;
      }
    }
    return { v: Array.prototype.slice.call(v), aspect: pw / ph, holes: holes(label, w, p) };
  }

  /** Enclosed gaps inside a piece, and where the first one sits (0 top .. 1 bottom). */
  function holes(label, w, p) {
    var pw = p.maxX - p.minX + 3, ph = p.maxY - p.minY + 3, seen = new Uint8Array(pw * ph);
    function ink(x, y) {
      var X = p.minX + x - 1, Y = p.minY + y - 1;
      return X >= p.minX && X <= p.maxX && Y >= p.minY && Y <= p.maxY && label[Y * w + X] === p.id;
    }
    var found = [];
    for (var s = 0; s < pw * ph; s++) {
      if (seen[s]) continue;
      var sx = s % pw, sy = (s - sx) / pw;
      if (ink(sx, sy)) continue;
      var st = [s], touches = false, sumY = 0, n = 0;
      seen[s] = 1;
      while (st.length) {
        var q = st.pop(), qx = q % pw, qy = (q - qx) / pw;
        n++; sumY += qy;
        if (qx === 0 || qy === 0 || qx === pw - 1 || qy === ph - 1) touches = true;
        var nb = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        for (var k = 0; k < 4; k++) {
          var nx = qx + nb[k][0], ny = qy + nb[k][1];
          if (nx < 0 || ny < 0 || nx >= pw || ny >= ph) continue;
          var ni = ny * pw + nx;
          if (!seen[ni] && !ink(nx, ny)) { seen[ni] = 1; st.push(ni); }
        }
      }
      if (!touches && n >= 2) found.push((sumY / n - 1) / (ph - 2));
    }
    return found;
  }

  /* ---------- telling digits apart ---------- */

  function dist(a, b) { var s = 0; for (var i = 0; i < a.length; i++) { var t = a[i] - b[i]; s += t * t; } return s; }

  /**
   * Which digit a shape is. templates: { '0': [v, v, ...], ... } from learn().
   * Returns { digit, sure } where sure is 0..1 (how much better the best match is than the next digit).
   */
  function classify(gl, templates) {
    var best = null, bestD = Infinity, second = Infinity;
    Object.keys(templates || {}).forEach(function (dg) {
      var dmin = Infinity;
      templates[dg].forEach(function (t) { var dd = dist(gl.v, t); if (dd < dmin) dmin = dd; });
      if (dmin < bestD) { second = bestD; bestD = dmin; best = dg; } else if (dmin < second) second = dmin;
    });
    // Shape rules for digits never seen yet: 8 has two holes; 0 has one big middle hole and is wide.
    var rule = null;
    if (gl.holes.length >= 2) rule = '8';
    else if (gl.holes.length === 1 && gl.holes[0] > 0.35 && gl.holes[0] < 0.65 && gl.aspect > 0.55) rule = '0';
    if (rule && (!templates || !templates[rule]) && (best === null || bestD > 6)) return { digit: rule, sure: 0.5 };
    if (best === null) return { digit: '?', sure: 0 };
    var sure = second === Infinity ? 0.6 : Math.max(0, Math.min(1, 1 - bestD / second));
    if (bestD > 12) sure = Math.min(sure, 0.2);           // nothing looks much like it
    return { digit: best, sure: sure };
  }

  /** Read every slot. slots: [{ id, x, y, size or w and h }] layout units; t: { s, ox, oy } from align(). */
  function readTab(img, slots, t, templates) {
    return slots.map(function (sl) {
      // The count's font doesn't grow with big slots, so cut digits as if every slot were 78 units.
      var rect = { x: t.ox + t.s * sl.x, y: t.oy + t.s * sl.y, z: t.s * Math.min(TEXT, sl.w || sl.size, sl.h || sl.size) };
      var gs = glyphs(img, rect);
      if (!gs.length) return { id: sl.id, value: 0, sure: 1, glyphs: [] };
      var text = '', sure = 1;
      gs.forEach(function (g) { var c = classify(g, templates); text += c.digit; sure = Math.min(sure, c.sure); });
      var value = /^\d+$/.test(text) ? parseInt(text, 10) : null;
      return { id: sl.id, value: value, text: text, sure: value === null ? 0 : sure, glyphs: gs };
    });
  }

  /**
   * Add the digit shapes of a slot you corrected. Returns true if the digits lined up.
   * known (optional): every shape already in use. A shape that is a near-exact copy of a known shape
   * for a different digit is skipped: that's a typo or a changed amount, not a misread.
   */
  function learn(templates, gs, valueText, maxPerDigit, known) {
    var s = String(valueText);
    if (!/^\d+$/.test(s) || s.length !== gs.length) return false;
    var cap = maxPerDigit || 12;
    for (var i = 0; i < s.length; i++) {
      var list = templates[s[i]] = templates[s[i]] || [];
      var v = gs[i].v.map(function (x) { return Math.round(x * 100) / 100; });
      if (list.some(function (t) { return dist(t, v) < 0.5; })) continue;   // already have one like it
      var clash = known && Object.keys(known).some(function (d) {
        return d !== s[i] && known[d].some(function (t) { return dist(t, v) < 1; });
      });
      if (clash) continue;
      list.push(v);
      if (list.length > cap) list.shift();
    }
    return true;
  }

  return { align: align, find: find, detect: detect, coverage: coverage, bounds: bounds, score: score, readTab: readTab, learn: learn, classify: classify, glyphs: glyphs,
           _internal: { shrinkGray: shrinkGray, quickScore: quickScore, bandScore: bandScore }, MIN_SCORE: MIN_SCORE, MIN_COVERAGE: MIN_COVERAGE, GW: GW, GH: GH };
});
