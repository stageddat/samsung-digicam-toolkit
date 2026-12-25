// Samsung-style date stamp: draw, detect and remove.
// All geometry is defined on the camera's 4000x3000 frame and scaled to the actual image.
(function () {
  'use strict';

  const F = window.STAMP_FONT;
  const REF_W = F.ref_width;                 // 4000
  const [ORIGIN_X, ORIGIN_Y] = F.origin;     // pen start of the first glyph, top of glyph window
  const DATE_X = 3207;                       // pen start when the stamp is only a date (measured on ES65 photos)
  const GH = F.height;                       // glyph window height (108)
  const PAD = F.pad;                         // glyph window starts PAD px left of the pen
  const BOTTOM_GAP = 3000 - ORIGIN_Y;        // distance from glyph window top to image bottom
  const INK_TOP = 7, INK_BOTTOM = 100;       // visible rows inside the glyph window

  // ---------- glyph bitmaps ----------
  const glyphCanvas = {};
  function unpack(b64, n) {
    const raw = atob(b64), out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = (raw.charCodeAt(i >> 3) >> (7 - (i & 7))) & 1;
    return out;
  }
  function glyph(ch) {
    if (glyphCanvas[ch] !== undefined) return glyphCanvas[ch];
    const g = F.glyphs[ch];
    if (!g || !g.w) return (glyphCanvas[ch] = null);
    const n = g.w * GH, core = unpack(g.core, n), outl = unpack(g.outline, n);
    const c = document.createElement('canvas');
    c.width = g.w; c.height = GH;
    const ctx = c.getContext('2d'), img = ctx.createImageData(g.w, GH);
    const [fr, fg, fb] = F.colors.fill, [or, og, ob] = F.colors.outline;
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      if (core[i]) { img.data[p] = fr; img.data[p + 1] = fg; img.data[p + 2] = fb; img.data[p + 3] = 255; }
      else if (outl[i]) { img.data[p] = or; img.data[p + 1] = og; img.data[p + 2] = ob; img.data[p + 3] = 255; }
    }
    ctx.putImageData(img, 0, 0);
    return (glyphCanvas[ch] = c);
  }

  // ---------- text ----------
  const pad2 = (n) => String(n).padStart(2, '0');
  function stampText(t, o) {
    const d = new Date(t);
    const Y = String(d.getUTCFullYear()), M = pad2(d.getUTCMonth() + 1), D = pad2(d.getUTCDate());
    const date = o.format === 'YMD' ? `${Y}/${M}/${D}` : o.format === 'MDY' ? `${M}/${D}/${Y}` : `${D}/${M}/${Y}`;
    if (o.content === 'date') return date;
    const h = d.getUTCHours(), mi = pad2(d.getUTCMinutes());
    if (o.clock === '24') return `${date} ${pad2(h)}:${mi}`;
    return `${date} ${pad2(h % 12 || 12)}:${mi} ${h < 12 ? 'AM' : 'PM'}`;
  }

  function textAdvance(text) {
    let w = 0;
    for (const ch of text) w += (F.glyphs[ch] || F.glyphs[' ']).adv;
    return w;
  }

  // Render the text at reference scale (1 unit = 1 px on a 4000-wide photo).
  function textCanvas(text) {
    const adv = textAdvance(text);
    const c = document.createElement('canvas');
    c.width = adv + PAD * 2 + 16; c.height = GH;
    const ctx = c.getContext('2d');
    let x = 0;
    for (const ch of text) {
      const g = glyph(ch);
      if (g) ctx.drawImage(g, x, 0);
      x += (F.glyphs[ch] || F.glyphs[' ']).adv;
    }
    return { canvas: c, adv };
  }

  // Where the glyph window's top-left goes, in image pixels.
  // o.uncrop (>= 1) = long side of the uncropped photo / long side of W x H, so a crop keeps the stamp's size.
  function placement(W, H, adv, o) {
    const b = (Math.max(W, H) * (o.uncrop || 1)) / REF_W;   // camera scale
    // never wider than the picture (big sizes on narrow portrait crops)
    const s = Math.min(b * (o.size / 100), (W * 0.96) / adv);
    const inkW = adv * s, m = Math.round(Math.min(W, H) * 0.05);
    let x, y;   // pen start & window top
    switch (o.position) {
      case 'br': x = Math.max(0, W - m - inkW); y = H - m - INK_BOTTOM * s; break;
      case 'bl': x = Math.min(m, W - inkW); y = H - m - INK_BOTTOM * s; break;
      case 'tr': x = Math.max(0, W - m - inkW); y = m - INK_TOP * s; break;
      case 'tl': x = Math.min(m, W - inkW); y = m - INK_TOP * s; break;
      case 'custom': {
        // (cx, cy) = centre of the ink as a fraction of the image, kept fully inside the picture
        const inkH = (INK_BOTTOM - INK_TOP) * s;
        const ix = Math.min(Math.max(0, o.cx * W - inkW / 2), Math.max(0, W - inkW));
        const iy = Math.min(Math.max(0, o.cy * H - inkH / 2), Math.max(0, H - inkH));
        x = ix; y = iy - INK_TOP * s; break;
      }
      default: {
        // exactly where this camera puts it up to 100 %; a bigger stamp keeps the same baseline and
        // right end as at 100 % and grows to the left; on narrow pictures it is pushed back inside
        x = (o.content === 'date' ? DATE_X : ORIGIN_X) * b + Math.min(0, adv * b - inkW);
        // doesn't fit (cropped or portrait picture): keep a margin like the camera's right one
        if (x + inkW > W) x = Math.max(0, W - inkW - Math.min(120 * b, (W - inkW) / 2));
        y = H - (BOTTOM_GAP - INK_BOTTOM) * b - INK_BOTTOM * s;
      }
    }
    return { s, x, y };
  }

  function draw(ctx, W, H, t, o) {
    const text = stampText(t, o);
    const { canvas, adv } = textCanvas(text);
    const { s, x, y } = placement(W, H, adv, o);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // a touch of softness, like the camera's JPEG encoder gives the real stamp
    if (s >= 0.5 && 'filter' in ctx) ctx.filter = `blur(${(0.9 * s).toFixed(2)}px)`;
    ctx.drawImage(canvas, x - PAD * s, y, canvas.width * s, GH * s);
    ctx.restore();
    return text;
  }

  // Box covering the drawn ink, in image pixels (for the close-up view).
  function bounds(W, H, t, o) {
    const adv = textAdvance(stampText(t, o));
    const { s, x, y } = placement(W, H, adv, o);
    return { x, y: y + INK_TOP * s, w: adv * s, h: (INK_BOTTOM - INK_TOP) * s, s };
  }

  // ---------- detection / removal (camera position only) ----------
  function stampRegion(W, H) {
    const s = Math.max(W, H) / REF_W;
    // generous on the left: any ink left outside the region would be used as background by the fill
    const x0 = Math.max(0, Math.floor((ORIGIN_X - 80) * s)), x1 = Math.min(W, Math.ceil(3880 * s));
    const y0 = Math.max(0, Math.floor((H - BOTTOM_GAP * s) - 4 * s)), y1 = Math.min(H, Math.ceil(H - BOTTOM_GAP * s + (GH + 4) * s));
    return { s, x0, x1, y0, y1 };
  }

  // Sample points of the characters a date is made of, in reference pixels from the pen position.
  let datePoints = null;
  function dateGlyphs() {
    if (datePoints) return datePoints;
    datePoints = {};
    for (const ch of '0123456789/') {
      const g = F.glyphs[ch], n = g.w * GH;
      const points = (bits) => {
        const out = [];
        for (let i = 0, k = 0; i < n; i++) if (bits[i] && k++ % 11 === 0) out.push([(i % g.w) - PAD + 0.5, ((i / g.w) | 0) + 0.5]);
        return out;
      };
      datePoints[ch] = { adv: g.adv, core: points(unpack(g.core, n)), outline: points(unpack(g.outline, n)) };
    }
    return datePoints;
  }

  // Tries to read a date where the camera writes it. For each character it compares how much of the glyph is
  // yellow with how much of its outline is: about 1 on a real stamp, about 0 on anything else (over all the
  // ES65 and ES70 photos tested: 0.45 or more with a stamp, 0.12 or less without).
  // Returns the pen start in reference pixels, or null if there is no date.
  const MIN_READ = 0.28;
  function readDate(data, W, H, s) {
    const G = dateGlyphs(), top = H - BOTTOM_GAP * s;
    const yellow = (pts, pen, k) => {
      let n = 0;
      for (const [px, py] of pts) {
        const x = Math.round((pen + px * k) * s - 0.5), y = Math.round(top + py * s - 0.5);
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const p = (y * W + x) * 4, r = data[p], g = data[p + 1], b = data[p + 2];
        if (r > 150 && g > 150 && b < 170 && Math.min(r, g) - b > 50) n++;
      }
      return n / pts.length;
    };
    let best = MIN_READ, at = null;
    // small photos have slightly narrower letters (0.96)
    for (const start of [ORIGIN_X, DATE_X]) for (let j = -16; j <= 16; j += 4) for (const k of [1, 0.96]) {
      for (const pattern of ['dddd/dd/dd', 'dd/dd/dddd']) {
        let pen = start + j, sum = 0;
        for (const c of pattern) {
          let top1 = -1, adv = 0;
          for (const ch of c === 'd' ? '0123456789' : '/') {
            const v = yellow(G[ch].core, pen, k) - yellow(G[ch].outline, pen, k);
            if (v > top1) { top1 = v; adv = G[ch].adv; }
          }
          sum += top1; pen += adv * k;
        }
        if (sum / pattern.length > best) { best = sum / pattern.length; at = start + j; }
      }
    }
    return at;
  }

  // Returns a hole mask over the region (1 = stamp pixel to replace) or null if no stamp is there.
  function findStamp(data, W, H) {
    const R = stampRegion(W, H), rw = R.x1 - R.x0, rh = R.y1 - R.y0;
    if (rw <= 0 || rh <= 0) return null;
    const core = new Uint8Array(rw * rh), dark = new Uint8Array(rw * rh);
    let n = 0, minX = rw, maxX = -1;
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const p = ((R.y0 + y) * W + R.x0 + x) * 4, r = data[p], g = data[p + 1], b = data[p + 2];
      const i = y * rw + x;
      if (r > 170 && g > 170 && b < 150) { core[i] = 1; n++; if (x < minX) minX = x; if (x > maxX) maxX = x; }
      else if (b < 90 && r < 170 && g < 170) dark[i] = 1;
    }
    // a real stamp has lots of yellow ink spread over most of the stamp width
    if (n < 2500 * R.s * R.s || maxX - minX < 600 * R.s) return null;
    const rad = Math.max(2, Math.round(8 * R.s));
    const near = dilate(core, rw, rh, rad);
    const hole = new Uint8Array(rw * rh);
    for (let i = 0; i < hole.length; i++) {
      const o = near[i] && dark[i] && !core[i];
      hole[i] = core[i] || o ? 1 : 0;
    }
    // roof tiles, grass or food can be just as yellow, but no date can be read on them
    const pen = readDate(data, W, H, R.s);
    if (pen === null) return null;
    // yellow things to the left of the stamp are part of the photo
    const left = Math.max(0, Math.floor((pen - PAD - 24) * R.s) - R.x0);
    minX = Math.max(minX, left);
    const grown = dilate(hole, rw, rh, Math.max(1, Math.round(4 * R.s)));
    // plus the full band behind the text, so no ink fragments survive
    const by0 = Math.max(0, Math.round(3 * R.s)), by1 = Math.min(rh, Math.round((GH - 3) * R.s + 8 * R.s));
    const bx0 = Math.max(0, minX - Math.round(10 * R.s)), bx1 = Math.min(rw, maxX + Math.round(10 * R.s));
    for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) grown[y * rw + x] = 1;
    for (let y = 0; y < rh; y++) grown.fill(0, y * rw, y * rw + left);
    return { R, rw, rh, mask: grown };
  }

  function dilate(m, w, h, r) {
    // separable square dilation
    const tmp = new Uint8Array(m.length), out = new Uint8Array(m.length);
    for (let y = 0; y < h; y++) {
      let run = -1e9;
      for (let x = 0; x < w; x++) { if (m[y * w + x]) run = x; if (x - run <= r) tmp[y * w + x] = 1; }
      run = 1e9;
      for (let x = w - 1; x >= 0; x--) { if (m[y * w + x]) run = x; if (run - x <= r) tmp[y * w + x] = 1; }
    }
    for (let x = 0; x < w; x++) {
      let run = -1e9;
      for (let y = 0; y < h; y++) { if (tmp[y * w + x]) run = y; if (y - run <= r) out[y * w + x] = 1; }
      run = 1e9;
      for (let y = h - 1; y >= 0; y--) { if (tmp[y * w + x]) run = y; if (run - y <= r) out[y * w + x] = 1; }
    }
    return out;
  }

  // Fill masked pixels from the surrounding background, outside-in (a simplified Telea inpaint).
  function inpaint(data, W, H, found) {
    const { R, rw, mask } = found, rh = found.rh;
    const M = 6;   // margin of real pixels around the region
    const ox = Math.max(0, R.x0 - M), oy = Math.max(0, R.y0 - M);
    const bw = Math.min(W, R.x1 + M) - ox, bh = Math.min(H, R.y1 + M) - oy;
    const hole = new Uint8Array(bw * bh);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      if (mask[y * rw + x]) hole[(y + R.y0 - oy) * bw + (x + R.x0 - ox)] = 1;
    }
    // BFS order from the known border inwards
    const order = [], dist = new Int32Array(bw * bh).fill(-1);
    let q = [];
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const i = y * bw + x;
      if (!hole[i]) continue;
      for (let dy = -1; dy <= 1 && dist[i] < 0; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < bw && yy < bh && !hole[yy * bw + xx]) { dist[i] = 1; q.push(i); break; }
      }
    }
    while (q.length) {
      const next = [];
      for (const i of q) {
        order.push(i);
        const x = i % bw, y = (i / bw) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= bw || yy >= bh) continue;
          const j = yy * bw + xx;
          if (hole[j] && dist[j] < 0) { dist[j] = dist[i] + 1; next.push(j); }
        }
      }
      q = next;
    }
    const known = new Uint8Array(bw * bh);
    for (let i = 0; i < known.length; i++) known[i] = hole[i] ? 0 : 1;
    const r = 4;
    for (const i of order) {
      const x = i % bw, y = (i / bw) | 0;
      let sr = 0, sg = 0, sb = 0, sw = 0;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= bw || yy >= bh) continue;
        const j = yy * bw + xx;
        if (!known[j]) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 > r * r) continue;
        // prefer pixels that were filled earlier (closer to real background)
        const w = 1 / (d2 * (1 + (hole[j] ? dist[j] : 0) * 0.15));
        const p = ((yy + oy) * W + xx + ox) * 4;
        sr += data[p] * w; sg += data[p + 1] * w; sb += data[p + 2] * w; sw += w;
      }
      const p = ((y + oy) * W + x + ox) * 4;
      if (sw) { data[p] = sr / sw; data[p + 1] = sg / sw; data[p + 2] = sb / sw; }
      known[i] = 1;
    }
    // The outside-in fill leaves streaks and a seam where the fronts meet. Relax it into a smooth
    // (harmonic) blend of the border, then put back grain like the photo's own noise.
    const n = bw * bh, buf = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    for (let i = 0; i < n; i++) {
      const p = (((i / bw) | 0) + oy) * W * 4 + ((i % bw) + ox) * 4;
      buf[0][i] = data[p]; buf[1][i] = data[p + 1]; buf[2][i] = data[p + 2];
    }
    const inner = order.filter((i) => { const x = i % bw, y = (i / bw) | 0; return x > 0 && y > 0 && x < bw - 1 && y < bh - 1; });
    let depth = 0;
    for (const i of inner) if (dist[i] > depth) depth = dist[i];
    const omega = 1.85, iters = Math.min(400, 40 + 2 * depth);   // enough sweeps to reach the middle of the hole
    for (let it = 0; it < iters; it++) {
      for (const b of buf) for (const i of inner) b[i] += omega * ((b[i - 1] + b[i + 1] + b[i - bw] + b[i + bw]) / 4 - b[i]);
    }
    // grain: local noise of the known pixels around the hole (difference from a 3x3 mean)
    let ss = 0, cnt = 0;
    for (let y = 1; y < bh - 1; y++) for (let x = 1; x < bw - 1; x++) {
      const i = y * bw + x;
      if (hole[i]) continue;
      let near = false;
      for (let d = -3; d <= 3 && !near; d++) { const j = i + d * bw; if (j >= 0 && j < n && hole[j]) near = true; }
      if (!near) continue;
      const b = buf[1];
      const m = (b[i - bw - 1] + b[i - bw] + b[i - bw + 1] + b[i - 1] + b[i + 1] + b[i + bw - 1] + b[i + bw] + b[i + bw + 1]) / 8;
      ss += (b[i] - m) * (b[i] - m); cnt++;
    }
    const sigma = cnt ? Math.min(12, Math.sqrt(ss / cnt) * 0.85) : 0;
    let seed = 12345;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (const i of order) {
      const g = sigma ? (rnd() + rnd() + rnd() - 1.5) * 2 * sigma : 0;   // ~gaussian, same for all channels
      const p = (((i / bw) | 0) + oy) * W * 4 + ((i % bw) + ox) * 4;
      data[p] = buf[0][i] + g; data[p + 1] = buf[1][i] + g; data[p + 2] = buf[2][i] + g;
    }
  }

  // Remove the camera stamp from an ImageData in place. Returns true if one was found.
  function remove(img) {
    const found = findStamp(img.data, img.width, img.height);
    if (!found) return false;
    inpaint(img.data, img.width, img.height, found);
    return true;
  }

  function detect(img) { return !!findStamp(img.data, img.width, img.height); }

  window.Stamp = { draw, bounds, remove, detect, stampText, stampRegion };
})();
