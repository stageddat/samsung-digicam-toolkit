// Stamp geometry: the stamp must always land fully inside the picture,
// whatever the size, position, format, orientation or crop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
globalThis.window = globalThis.window || {};
vm.runInThisContext(readFileSync(join(root, 'font.js'), 'utf8'));
vm.runInThisContext(readFileSync(join(root, 'js/stamp.js'), 'utf8'));
const Stamp = window.Stamp;

const T = Date.UTC(2026, 11, 5, 19, 20, 45);
const formats = [
  { format: 'DMY', content: 'datetime', clock: '12' },
  { format: 'YMD', content: 'datetime', clock: '24' },
  { format: 'MDY', content: 'date', clock: '12' },
];

test('camera position at 100 % matches the camera', () => {
  const b = Stamp.bounds(4000, 3000, T, { ...formats[0], position: 'camera', size: 100 });
  assert.equal(Math.round(b.x), 2648);
  assert.equal(Math.round(b.y + b.h), 2760);
});

test('camera position starts at the camera spot whatever the text (AM is wider than PM)', () => {
  for (const h of [1, 13]) {
    const t = Date.UTC(2010, 0, 1, h, 31);
    const b = Stamp.bounds(4000, 3000, t, { ...formats[0], position: 'camera', size: 100 });
    assert.equal(Math.round(b.x), 2648, Stamp.stampText(t, formats[0]));
  }
});

test('the removal search region covers the whole stamp at the camera spot', () => {
  const R = Stamp.stampRegion(4000, 3000);
  const b = Stamp.bounds(4000, 3000, T, { ...formats[0], position: 'camera', size: 100 });
  assert.ok(R.x0 <= b.x - 40 && R.x1 >= b.x + b.w);
});

test('bigger camera stamps grow to the left and keep the baseline', () => {
  const base = Stamp.bounds(4000, 3000, T, { ...formats[0], position: 'camera', size: 100 });
  const big = Stamp.bounds(4000, 3000, T, { ...formats[0], position: 'camera', size: 150 });
  assert.ok(big.x < base.x);
  assert.ok(Math.abs(big.y + big.h - (base.y + base.h)) < 1);
});

test('the stamp always fits inside the picture', () => {
  // [W, H, uncrop]: landscape, portrait, 1:1 and 16:9 crops of a 4000x3000 frame, a small resize
  const frames = [[4000, 3000, 1], [3000, 4000, 1], [3000, 3000, 4 / 3], [4000, 2250, 1], [1024, 768, 1], [2250, 4000, 1]];
  const positions = ['camera', 'br', 'bl', 'tr', 'tl', 'custom'];
  for (const [W, H, uncrop] of frames) for (const position of positions) for (const f of formats) {
    for (let size = 40; size <= 200; size += 20) for (const [cx, cy] of [[0, 0], [1, 1], [0.5, 0.5], [0.99, 0.01]]) {
      const b = Stamp.bounds(W, H, T, { ...f, position, size, cx, cy, uncrop });
      const where = `${W}x${H} ${position} ${f.format}/${f.content} ${size}% (${cx},${cy})`;
      assert.ok(b.x >= -0.5 && b.y >= -0.5, where + ' starts outside');
      assert.ok(b.x + b.w <= W + 0.5 && b.y + b.h <= H + 0.5, where + ' ends outside');
    }
  }
});

test('when the camera spot does not fit, the stamp keeps a right margin', () => {
  const b = Stamp.bounds(3000, 3000, T, { ...formats[0], position: 'camera', size: 100, uncrop: 4 / 3 });
  assert.ok(3000 - (b.x + b.w) >= 100);
});

test('a crop keeps the stamp at the size of the uncropped photo', () => {
  const full = Stamp.bounds(4000, 3000, T, { ...formats[0], position: 'br', size: 100 });
  const square = Stamp.bounds(3000, 3000, T, { ...formats[0], position: 'br', size: 100, uncrop: 4 / 3 });
  assert.ok(Math.abs(full.w - square.w) < 0.5);
});

// ---------- detection ----------
// A flat picture with the stamp painted from the font's own bitmaps (no canvas in Node).
const bits = (b64, n) => {
  const raw = atob(b64);
  return Uint8Array.from({ length: n }, (_, i) => (raw.charCodeAt(i >> 3) >> (7 - (i & 7))) & 1);
};
function picture(W, H, colour) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) data.set([...colour(i % W, (i / W) | 0), 255], i * 4);
  return { data, width: W, height: H };
}
function paintStamp(img, text, o) {
  const F = window.STAMP_FONT, { width: W, height: H } = img;
  const b = Stamp.bounds(W, H, T, { ...o, position: 'camera', size: 100 }), s = b.s;
  const top = b.y - 7 * s;
  let pen = b.x;
  for (const ch of text) {
    const g = F.glyphs[ch];
    if (g.w) {
      const n = g.w * F.height, core = bits(g.core, n), outline = bits(g.outline, n);
      for (let y = Math.floor(top); y < top + F.height * s; y++) for (let x = Math.floor(pen - F.pad * s); x < pen + (g.w - F.pad) * s; x++) {
        const gx = Math.floor((x + 0.5 - pen) / s + F.pad), gy = Math.floor((y + 0.5 - top) / s);
        if (gx < 0 || gy < 0 || gx >= g.w || gy >= F.height) continue;
        const i = gy * g.w + gx;
        if (core[i]) img.data.set(F.colors.fill, (y * W + x) * 4);
        else if (outline[i]) img.data.set(F.colors.outline, (y * W + x) * 4);
      }
    }
    pen += g.adv * s;
  }
}
const inks = (img, x0, x1) => {
  let n = 0;
  for (let y = Math.floor(img.height * 0.88); y < img.height * 0.93; y++) for (let x = x0; x < x1; x++) {
    const p = (y * img.width + x) * 4;
    if (img.data[p] > 200 && img.data[p + 1] > 200 && img.data[p + 2] < 140) n++;
  }
  return n;
};

test('a date-only stamp goes where the camera puts it, further right', () => {
  const b = Stamp.bounds(1024, 768, T, { format: 'YMD', content: 'date', position: 'camera', size: 100 });
  assert.ok(Math.abs(b.x - 821) <= 1);   // measured on ES65 photos
});

test('finds and removes stamps of every format and photo size', () => {
  for (const [W, H] of [[4000, 3000], [3648, 2736], [2560, 1920], [1024, 768]]) for (const o of formats) {
    const img = picture(W, H, () => [90, 90, 95]), where = `${W} ${o.format} ${o.content}`;
    assert.equal(Stamp.detect(img), false, where + ' without a stamp');
    paintStamp(img, Stamp.stampText(T, o), o);
    assert.equal(Stamp.remove(img), true, where);
    assert.equal(inks(img, 0, W), 0, where + ' leaves ink');
  }
});

test('yellow things with dark gaps are not a stamp', () => {
  // roof tiles / grass: yellow and dark stripes at several widths
  for (const step of [4, 7, 12, 20]) {
    const img = picture(1024, 768, (x, y) => ((x + (y >> 1)) % step < step / 2 ? [230, 200, 90] : [60, 50, 20]));
    assert.equal(Stamp.detect(img), false, `stripes of ${step} px`);
  }
});

test('removing a date-only stamp leaves the yellow things on its left alone', () => {
  const o = formats[2], img = picture(1024, 768, (x) => (x > 690 && x < 760 ? [240, 220, 80] : [90, 90, 95]));
  paintStamp(img, Stamp.stampText(T, o), o);
  const before = inks(img, 690, 760);
  assert.equal(Stamp.remove(img), true);
  assert.equal(inks(img, 690, 760), before);
});
