// Samsung Digicam Toolkit: UI, processing pipeline and export.
(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const pad2 = (n) => String(n).padStart(2, '0');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------------- state ----------------
  // photo: {id, file, name, info, date, dateSrc, thumbUrl, hasStamp, selected, w, h,
  //         edit (this photo's own settings, see blankEdit),
  //         eyes (red eyes to fix: [{x, y, r, kind, auto}] as fractions of the camera frame's width/height,
  //               r of its width; undefined = not looked for yet)}
  const photos = [];
  let current = null;
  let view = 'fit';
  let comparing = false;
  let cancelled = false;

  // Every photo carries its own settings; the panel writes them to the photos in the chosen scope.
  const blankEdit = () => ({
    date: { mode: 'keep', days: 0, hours: 0, minutes: 0, seconds: 0 },   // offset from the photo's original date
    stamp: { action: 'keep', format: 'DMY', content: 'datetime', clock: '12', position: 'camera', size: 100,
      cx: 0.8, cy: 0.9, onRotate: 'frame' },
    adjust: { ...Adjust.DEFAULTS, preset: 'none' },
    redeye: { auto: false, pupil: 100, darken: 50, catchlight: true },
    frame: { crop: 'none', rotate: 0 },
  });
  const cloneEdit = (e) => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, { ...v }]));
  // export options, shared by all photos
  const defaults = () => ({ out: { size: 'orig', quality: 92, name: 'same' } });
  let S = defaults();
  let base = blankEdit();   // what newly added photos start with: follows the changes made to all photos

  // remember tool settings between visits (best effort only)
  const STORE_KEY = 'es70-toolkit-settings';
  const known = (to, from) => { for (const k of Object.keys(to)) if (from && from[k] !== undefined) to[k] = from[k]; };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (saved) {
      known(base.stamp, saved.stamp);
      known(base.redeye, saved.redeye);
      known(S.out, saved.out);
      base.frame.crop = saved.crop || (saved.out && saved.out.crop) || 'none';   // older versions kept it in "out"
    }
  } catch (e) { /* storage unavailable */ }
  function persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ stamp: base.stamp, redeye: base.redeye, crop: base.frame.crop, out: S.out }));
    } catch (e) { /* ignore */ }
  }

  // ---------------- scope: which photos a change goes to ----------------
  let scope = 'all';   // 'this' | 'selected' | 'all'
  function targets() {
    if (scope === 'all') return photos.slice();
    if (scope === 'selected') return photos.filter((p) => p.selected);
    return current ? [current] : [];
  }
  // the photo whose values the panel shows: the one on screen, unless it is out of the scope
  function refPhoto(ts = targets()) { return ts.includes(current) ? current : ts[0] || current; }

  // Change the settings of the photos in scope. patch: {group: {key: value}}, or a function of the photo's edit
  // that returns one. Changes with the same key in quick succession (a slider) are undone as one step.
  function edit(patch, key = null, quiet = false) {
    const ts = targets();
    if (photos.length && !ts.length) return;
    pushUndo(ts, { key });
    const put = (e) => {
      for (const [group, values] of Object.entries(typeof patch === 'function' ? patch(e) : patch)) Object.assign(e[group], values);
    };
    for (const p of ts) put(p.edit);
    if (scope === 'all' || !photos.length) { put(base); base.frame.rotate = 0; }
    if (!quiet) changed();
  }

  const UNDO_MAX = 100;
  const undoStack = [];   // {base, out, photos: [{p, edit, eyes, eyesScanned}], removed (photos taken off the list)}
  let undoKey = null, undoTime = 0;
  // eyes: the change touches the red eyes too; out: and the export options
  function pushUndo(list, { key = null, eyes = false, out = false } = {}) {
    const now = Date.now();
    const same = key && key === undoKey && (key.startsWith('drag') || now - undoTime < 1000);
    undoKey = key; undoTime = now;
    if (same) return;
    undoStack.push({ base: cloneEdit(base), out: out ? { ...S.out } : null,
      photos: list.map((p) => ({ p, edit: cloneEdit(p.edit), ...(eyes ? { eyes: p.eyes, eyesScanned: p.eyesScanned } : {}) })) });
    if (undoStack.length > UNDO_MAX) undoStack.shift();
  }
  function undo() {
    const u = undoStack.pop();
    if (!u) return;
    undoKey = null; reMsg = '';
    base = u.base;
    if (u.out) S.out = u.out;
    for (const { p, ...old } of u.photos) Object.assign(p, old);
    if (u.removed) putBack(u.removed);
    changed();
    autoScan(current);
  }

  function setScope(v) {
    scope = v;
    undoKey = null;
    syncUi();
  }
  function selectionChanged() {
    undoKey = null;
    updateButtons();
    syncUi();
  }

  // ---------------- date helpers ----------------
  function fmtDate(t, withSec) {
    if (t == null) return '—';
    const d = new Date(t);
    return `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}` +
      (withSec ? ':' + pad2(d.getUTCSeconds()) : '');
  }
  function toLocalInput(t) {
    if (t == null) return '';
    const d = new Date(t);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
  }
  function fromLocalInput(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(v || '');
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) : null;
  }
  function fmtDelta(ms) {
    const sign = ms < 0 ? '−' : '+';
    let s = Math.round(Math.abs(ms) / 1000);
    const d = Math.floor(s / 86400); s -= d * 86400;
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    return `${sign}${d} d ${h} h ${m} min${s ? ` ${s} s` : ''}`;
  }
  const delta = (e) => ((((+e.date.days || 0) * 24 + (+e.date.hours || 0)) * 60 + (+e.date.minutes || 0)) * 60 + (+e.date.seconds || 0)) * 1000;
  // the same offset as whole days, hours, minutes and seconds (all with its sign)
  function splitDelta(ms) {
    let s = Math.round(ms / 1000);
    const take = (n) => { const v = Math.trunc(s / n); s -= v * n; return v + 0; };
    return { days: take(86400), hours: take(3600), minutes: take(60), seconds: s };
  }
  const newDate = (p) => (p.date == null ? null : p.date + delta(p.edit));

  // ---------------- geometry ----------------
  const CROPS = { none: 0, '3:2': 3 / 2, '16:9': 16 / 9, '1:1': 1 };
  // centred crop on a w x h frame; the ratio is long side : short side, so it follows the photo's orientation
  function cropRect(p, w, h) {
    const a = CROPS[p.edit.frame.crop];
    if (!a) return { x: 0, y: 0, w, h };
    const L = Math.max(w, h), Sh = Math.min(w, h);
    let nl = L, ns = Sh;
    if (L / Sh > a) nl = Math.round(Sh * a); else ns = Math.round(L / a);
    const cw = w >= h ? nl : ns, ch = w >= h ? ns : nl;
    return { x: Math.round((w - cw) / 2), y: Math.round((h - ch) / 2), w: cw, h: ch };
  }
  const rotOf = (p) => (((p && p.edit.frame.rotate) || 0) % 360 + 360) % 360;
  // rotation between the frame the new stamp is drawn on and the output picture
  const stampRot = (p) => (p.edit.stamp.onRotate === 'upright' ? 0 : rotOf(p));
  // size of the unrotated frame for an output picture of W x H (and the other way round)
  const frameDims = (W, H, rot) => (rot === 90 || rot === 270 ? [H, W] : [W, H]);
  // rect {x,y,w,h} on an unrotated fw x fh frame -> same rect on the picture rotated by rot (clockwise)
  function rotRect(r, fw, fh, rot) {
    if (rot === 90) return { x: fh - (r.y + r.h), y: r.x, w: r.h, h: r.w };
    if (rot === 180) return { x: fw - (r.x + r.w), y: fh - (r.y + r.h), w: r.w, h: r.h };
    if (rot === 270) return { x: r.y, y: fw - (r.x + r.w), w: r.h, h: r.w };
    return r;
  }
  // point as a fraction (a,b) of the rotated picture -> fraction (u,v) of the unrotated frame
  function unrotFrac(a, b, rot) {
    if (rot === 90) return [b, 1 - a];
    if (rot === 180) return [1 - a, 1 - b];
    if (rot === 270) return [1 - b, a];
    return [a, b];
  }
  // output scale for the size setting, applied to the cropped picture
  function outputScale(p, w, h) {
    const L = S.out.size === 'orig' ? Infinity : +S.out.size;
    const c = cropRect(p, w, h);
    return Math.min(1, L / Math.max(c.w, c.h));
  }
  // stamp options for one photo: 'replace' always at the camera's spot
  function stampOpts(p, w, h) {
    const c = cropRect(p, w, h);
    const o = { ...p.edit.stamp, uncrop: Math.max(w, h) / Math.max(c.w, c.h) };
    if (o.action === 'replace') { o.position = 'camera'; o.size = 100; }
    return o;
  }

  // ---------------- loading ----------------
  let nextId = 1;
  const pathOf = (f) => f.webkitRelativePath || f.name;
  const fileKey = (f) => pathOf(f) + ':' + f.size;
  const sortPhotos = () => photos.sort((a, b) => pathOf(a.file).localeCompare(pathOf(b.file), undefined, { numeric: true }));
  async function addFiles(fileList) {
    const files = Array.from(fileList).filter((f) => /\.jpe?g$/i.test(f.name) || f.type === 'image/jpeg');
    if (!files.length) return;
    const known = new Set(photos.map((p) => fileKey(p.file)));
    for (const file of files) {
      const key = fileKey(file);
      if (known.has(key)) continue;
      known.add(key);
      const head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
      let info;
      try { info = Exif.read(head); } catch (e) { continue; }   // not a valid JPEG
      const p = { id: nextId++, file, name: file.name, info, selected: false, hasStamp: null,
        date: info.date, dateSrc: info.date != null ? 'exif' : 'file', edit: cloneEdit(base) };
      if (p.date == null) p.date = Exif.naiveFromLocal(file.lastModified);
      const tb = Exif.thumbnailBlob(head, info);
      p.thumbUrl = tb ? URL.createObjectURL(tb) : null;
      photos.push(p);
    }
    sortPhotos();
    renderGrid();
    if (!current && photos.length) setCurrent(photos[0]);
    updateButtons();
    syncUi();
    scanQueue();
  }

  // A photo to try the app with: stamped 01/01/2010 by a camera with the wrong date.
  async function addSample() {
    const btn = $('#trySample');
    btn.disabled = true;
    try {
      const res = await fetch('docs/sample.jpg');
      if (!res.ok) throw new Error(res.status);
      const file = new File([await res.blob()], 'sample.jpg', { type: 'image/jpeg' });
      file.sample = true;
      await addFiles([file]);
    } catch (e) {
      btn.textContent = 'The sample could not be loaded. Try again';
    } finally {
      btn.disabled = false;
    }
  }

  // Take photos off the list (the files are not touched): the selected ones when changes go to the selection,
  // else the one on screen. Never all of them at once, that is what Clear is for.
  const removable = () => (scope === 'selected' ? targets() : current ? [current] : []);
  function removePhotos() {
    const list = removable();
    if (!list.length) return;
    pushUndo([]);
    undoStack[undoStack.length - 1].removed = { list, current };
    let next = current;
    if (list.includes(current)) {
      const i = photos.indexOf(current), left = (p) => !list.includes(p);
      next = photos.slice(i).find(left) || photos.slice(0, i).reverse().find(left) || null;
    }
    photos.splice(0, photos.length, ...photos.filter((p) => !list.includes(p)));
    photosChanged(next);
  }
  function putBack({ list, current: shown }) {
    const known = new Set(photos.map((p) => fileKey(p.file)));   // some may have been added again since
    photos.push(...list.filter((p) => !known.has(fileKey(p.file))));
    sortPhotos();
    photosChanged(photos.includes(shown) ? shown : current);
    scanQueue();
  }
  function photosChanged(next) {
    if (next !== current) { markDrag = null; if (!next) setMarking(false); }
    renderGrid();
    setCurrent(next);
  }

  // Background work: thumbnails for files without one, and stamp detection.
  let scanning = false;
  async function scanQueue() {
    if (scanning) return;
    scanning = true;
    try {
      // (photos can be added or removed meanwhile)
      for (let p; (p = photos.find((x) => !x.scanned));) {
        p.scanned = true;
        if (p.hasStamp !== null && p.thumbUrl) continue;
        try {
          const bmp = await createImageBitmap(p.file);
          p.w = bmp.width; p.h = bmp.height;
          if (!p.thumbUrl) {
            const c = document.createElement('canvas');
            const k = 240 / Math.max(bmp.width, bmp.height);
            c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
            c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
            p.thumbUrl = c.toDataURL('image/jpeg', 0.8);
          }
          if (p.hasStamp === null) {
            // only the stamp band is needed: decode just that strip into a small canvas
            const R = Stamp.stampRegion(bmp.width, bmp.height);
            const c = document.createElement('canvas');
            c.width = bmp.width; c.height = bmp.height;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(bmp, R.x0, R.y0, R.x1 - R.x0, R.y1 - R.y0, R.x0, R.y0, R.x1 - R.x0, R.y1 - R.y0);
            p.hasStamp = Stamp.detect(ctx.getImageData(0, 0, bmp.width, bmp.height));
          }
          bmp.close && bmp.close();
        } catch (e) {
          p.hasStamp = false;
        }
        updateTile(p);
        if (p === current) updateMeta();
        await new Promise((r) => setTimeout(r, 0));
      }
    } finally {
      scanning = false;
    }
  }

  // ---------------- grid ----------------
  function renderGrid() {
    const grid = $('#grid');
    grid.textContent = '';
    for (const p of photos) {
      const t = document.createElement('div');
      t.className = 'tile';
      t.dataset.id = p.id;
      t.innerHTML = '<img alt=""><span class="sel" title="Select"></span><div class="badges"></div><div class="cap"><span class="n"></span><span class="d"></span></div>';
      t.addEventListener('click', (e) => {
        if (e.target.classList.contains('sel') || e.ctrlKey || e.metaKey) { p.selected = !p.selected; updateTile(p); selectionChanged(); }
        else if (e.shiftKey && current) {
          const a = photos.indexOf(current), b = photos.indexOf(p);
          for (let i = Math.min(a, b); i <= Math.max(a, b); i++) { photos[i].selected = true; updateTile(photos[i]); }
          selectionChanged();
        } else setCurrent(p);
      });
      grid.appendChild(t);
      updateTile(p);
    }
    $('#dropHint').hidden = photos.length > 0;
    document.body.classList.toggle('empty', !photos.length);
  }

  function updateTile(p) {
    const t = document.querySelector(`.tile[data-id="${p.id}"]`);
    if (!t) return;
    const img = t.querySelector('img');
    if (p.thumbUrl && img.getAttribute('src') !== p.thumbUrl) img.src = p.thumbUrl;
    img.className = rotOf(p) ? 'r' + rotOf(p) : '';
    t.classList.toggle('selected', p.selected);
    t.classList.toggle('current', p === current);
    t.querySelector('.n').textContent = p.name.replace(/\.jpe?g$/i, '');
    t.querySelector('.d').textContent = fmtDate(newDate(p)).slice(0, 10);
    const badges = [];
    const e = p.edit, act = e.stamp.action;
    // what the photo has (plain) and what will be changed on it (yellow)
    if (p.hasStamp && (act === 'keep' || act === 'add')) badges.push(['stamp', 'Has a camera date stamp', 'info']);
    if (act === 'add') badges.push(['+ stamp', 'A date stamp is added']);
    if (act === 'replace' && p.hasStamp !== false) badges.push(['new stamp', 'The stamp is replaced']);
    if (act === 'remove' && p.hasStamp !== false) badges.push(['no stamp', 'The stamp is removed']);
    if (delta(e)) badges.push(['date', `Date changed (${fmtDelta(delta(e))})`]);
    if (rotOf(p)) badges.push([rotOf(p) + '°', 'Rotated']);
    if (e.frame.crop !== 'none') badges.push(['crop', `Cropped to ${e.frame.crop}`]);
    if (!Adjust.isNeutral(e.adjust)) badges.push(['look', 'Adjustments applied']);
    if (hasEyes(p)) badges.push(['eyes', 'Red eyes fixed']);
    const b = t.querySelector('.badges');
    const html = badges.map(([txt, title, cls]) => `<span class="badge ${cls || ''}" title="${title}">${txt}</span>`).join('');
    if (b.innerHTML !== html) b.innerHTML = html;
  }

  function updateButtons() {
    const n = photos.filter((p) => p.selected).length;
    $('#libCount').textContent = photos.length ? `${photos.length} photo${photos.length > 1 ? 's' : ''}` : 'No photos';
    $('#libSel').textContent = n ? `${n} selected` : '';
    $('#saveSel').textContent = n ? `Download selected (${n})` : 'Download selected';
    $('#saveAll').textContent = photos.length ? `Download all (${photos.length})` : 'Download all';
    $('#saveSel').disabled = !n;
    $('#saveAll').disabled = !photos.length;
    $('#saveOne').disabled = !current;
    for (const id of ['#selAll', '#selNone', '#clearAll']) $(id).disabled = !photos.length;
  }

  function setCurrent(p) {
    const prev = current;
    current = p;
    if (prev) updateTile(prev);
    if (p) updateTile(p);
    undoKey = null; reMsg = '';
    syncUi();
    syncZoomUi();
    updateButtons();
    updateMeta();
    schedulePreview();
    autoScan(p);
  }

  // with "fix on every photo" on, a photo is looked at the first time it is shown or saved
  let finderError = null;
  async function autoScan(p) {
    if (!p || !p.edit.redeye.auto || p.eyesScanned || p.scanPromise) return p && p.scanPromise;
    p.scanPromise = scanPhoto(p).catch((e) => { finderError = e; console.error(e); })
      .finally(() => { p.scanPromise = null; if (p === current) syncRedEyeUi(); });
    return p.scanPromise;
  }

  // ---------------- red eye ----------------
  const hasEyes = (p) => !!(p && p.eyes && p.eyes.length);
  const eyeOpts = ({ redeye: o }) => ({ pupil: o.pupil / 100, darken: o.darken / 100, catchlight: o.catchlight });

  // fix the photo's red eyes on a context holding its whole camera frame at w x h
  function fixEyes(ctx, p, w, h) {
    const o = eyeOpts(p.edit);
    for (const e of p.eyes) {
      const x = e.x * w, y = e.y * h, r = e.r * w;
      if (r < 0.75) continue;   // too small to see at this size
      const R = Math.ceil(r * 1.2 + 3);
      const x0 = Math.max(0, Math.floor(x - R)), y0 = Math.max(0, Math.floor(y - R));
      const x1 = Math.min(w, Math.ceil(x + R)), y1 = Math.min(h, Math.ceil(y + R));
      if (x1 - x0 < 2 || y1 - y0 < 2) continue;
      const img = ctx.getImageData(x0, y0, x1 - x0, y1 - y0);
      if (RedEye.fix(img, { x: x - x0, y: y - y0, r, kind: e.kind }, o)) ctx.putImageData(img, x0, y0);
    }
  }

  // pixels of the original photo around a point, at full resolution (for checks and clicks)
  function patchAt(bmp, x, y, R) {
    const x0 = Math.max(0, Math.floor(x - R)), y0 = Math.max(0, Math.floor(y - R));
    const pw = Math.max(1, Math.min(bmp.width, Math.ceil(x + R)) - x0), ph = Math.max(1, Math.min(bmp.height, Math.ceil(y + R)) - y0);
    const c = document.createElement('canvas');
    c.width = pw; c.height = ph;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, x0, y0, pw, ph, 0, 0, pw, ph);
    return { img: ctx.getImageData(0, 0, pw, ph), x0, y0 };
  }

  // Look for red eyes on photo p with the face finder; keeps only eyes with a red pupil in them.
  // Faces are looked for the way the photo is shown (its rotation), then sideways if none were found.
  let eyeScans = 0;
  async function scanPhoto(p) {
    eyeScans++;
    syncRedEyeUi();
    let bmp = null;
    try {
      bmp = await createImageBitmap(p.file);
      const W = bmp.width, H = bmp.height, k = Math.min(1, 2048 / Math.max(W, H));
      const c = document.createElement('canvas');
      c.width = Math.round(W * k); c.height = Math.round(H * k);
      const cctx = c.getContext('2d');
      cctx.imageSmoothingQuality = 'high';
      cctx.drawImage(bmp, 0, 0, c.width, c.height);
      const rot0 = rotOf(p);
      let found = [];
      for (const rot of [rot0, (rot0 + 90) % 360, (rot0 + 270) % 360]) {
        const rc = rotateCanvas(c, rot);
        const eyes = await EyeFinder.find(rc);
        // back to fractions of the unrotated frame
        found = eyes.map((e) => {
          const [u, v] = unrotFrac(e.x / rc.width, e.y / rc.height, rot);
          return { x: u, y: v, r: e.r / k / W };
        });
        if (found.length) break;
      }
      const eyes = [];
      for (const e of found) {
        const x = e.x * W, y = e.y * H, r = e.r * W;
        if (r < 2.5) continue;   // an iris this small has no pupil to see, let alone fix
        const { img, x0, y0 } = patchAt(bmp, x, y, r * 1.3 + 4);
        if (RedEye.check(img, { x: x - x0, y: y - y0, r }, 'red')) eyes.push({ ...e, kind: 'red', auto: true });
      }
      // hand-made fixes stay
      p.eyes = (p.eyes || []).filter((e) => !e.auto).concat(eyes);
      p.eyesScanned = true;
      return eyes.length;
    } finally {
      if (bmp && bmp.close) bmp.close();
      eyeScans--;
      if (p === current) { syncRedEyeUi(); schedulePreview(0); }
      updateTile(p);
    }
  }

  // ---------------- pipeline ----------------
  // The decoded photo being shown. The promise is cached, so calls made while it is still decoding share
  // one bitmap (two decodes would close the first one while a preview is still drawing it).
  let bitmapCache = null;   // {id, promise}
  function bitmapFor(p) {
    if (bitmapCache && bitmapCache.id === p.id) return bitmapCache.promise;
    const prev = bitmapCache;
    const promise = createImageBitmap(p.file).then((bmp) => {
      p.w = bmp.width; p.h = bmp.height;
      if (prev) prev.promise.then((b) => b.close && b.close(), () => {});
      return bmp;
    });
    bitmapCache = { id: p.id, promise };
    promise.catch(() => { if (bitmapCache && bitmapCache.promise === promise) bitmapCache = null; });
    return promise;
  }

  function needsPixelsFor(p, w, h) {
    return p.edit.stamp.action !== 'keep' || !Adjust.isNeutral(p.edit.adjust) || rotOf(p) !== 0 || hasEyes(p) ||
      p.edit.frame.crop !== 'none' || (S.out.size !== 'orig' && outputScale(p, w, h) < 1);
  }
  const needsPixels = () => !!current && needsPixelsFor(current, current.w || 4000, current.h || 3000);

  // The slow part (decode, stamp removal, crop, adjustments) only depends on these settings,
  // so the preview keeps its last result and redraws just the stamp while you drag it.
  let baseCache = null;   // {key, canvas, removed}
  function baseKey(p, w, h) {
    return [p.id, w, h, p.edit.stamp.action === 'replace' || p.edit.stamp.action === 'remove', p.edit.frame.crop, JSON.stringify(p.edit.adjust),
      hasEyes(p) ? JSON.stringify([p.eyes, p.edit.redeye.pupil, p.edit.redeye.darken, p.edit.redeye.catchlight]) : ''].join('|');
  }

  // Render photo p with current settings. extraScale < 1 renders a smaller preview.
  // Returns {canvas, removed} where removed tells if a stamp was found and taken out.
  function renderBitmap(p, bmp, extraScale, opts = {}) {
    const k = outputScale(p, bmp.width, bmp.height) * extraScale;
    const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
    const rot = rotOf(p);
    const newCanvas = (cw, ch) => { const c = document.createElement('canvas'); c.width = cw; c.height = ch; return c; };

    let pic, removed = false;
    const key = baseKey(p, w, h);
    if (opts.cache && !opts.original && baseCache && baseCache.key === key) {
      ({ canvas: pic, removed } = baseCache);
    } else {
      // 1) decode at output size, full camera frame (the old stamp's position is known there)
      let c = newCanvas(w, h);
      let ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp, 0, 0, w, h);
      if (opts.original) return { canvas: rotateCanvas(c, rot), removed: false };
      // 1b) red eyes, on the full camera frame where their positions were taken
      if (hasEyes(p)) fixEyes(ctx, p, w, h);
      // 2) take out the old stamp
      if (p.edit.stamp.action === 'replace' || p.edit.stamp.action === 'remove') {
        const img = ctx.getImageData(0, 0, w, h);
        removed = Stamp.remove(img);
        if (removed) ctx.putImageData(img, 0, 0);
      }
      // 3) crop (centred)
      const cr = cropRect(p, w, h);
      if (cr.w !== w || cr.h !== h) {
        const cc = newCanvas(cr.w, cr.h);
        const cctx = cc.getContext('2d', { willReadFrequently: true });
        cctx.drawImage(c, cr.x, cr.y, cr.w, cr.h, 0, 0, cr.w, cr.h);
        c = cc; ctx = cctx;
      }
      // 4) adjustments
      if (!Adjust.isNeutral(p.edit.adjust)) {
        const img = ctx.getImageData(0, 0, c.width, c.height);
        Adjust.apply(img, p.edit.adjust);
        ctx.putImageData(img, 0, 0);
      }
      pic = c;
      if (opts.cache) baseCache = { key, canvas: pic, removed };
    }

    // 5) new stamp, on the camera frame (turns with the photo, like the camera's own) or upright after rotating
    const d = newDate(p);
    const stampIt = (p.edit.stamp.action === 'add' || (p.edit.stamp.action === 'replace' && removed)) && d != null;
    const upright = rot && p.edit.stamp.onRotate === 'upright';
    const so = stampOpts(p, w, h);
    let c = pic;
    if (stampIt && !upright) {
      if (opts.cache) { c = newCanvas(pic.width, pic.height); c.getContext('2d').drawImage(pic, 0, 0); }   // keep the cached base clean
      Stamp.draw(c.getContext('2d'), c.width, c.height, d, so);
    }
    // 6) rotate
    c = rotateCanvas(c, rot);
    if (stampIt && upright) Stamp.draw(c.getContext('2d'), c.width, c.height, d, so);
    // never hand out the cached canvas itself
    if (c === pic && opts.cache) { const cc = newCanvas(c.width, c.height); cc.getContext('2d').drawImage(c, 0, 0); c = cc; }
    return { canvas: c, removed };
  }

  function rotateCanvas(c, rot) {
    if (!rot) return c;
    const w = c.width, h = c.height;
    const r = document.createElement('canvas');
    r.width = rot === 180 ? w : h; r.height = rot === 180 ? h : w;
    const rc = r.getContext('2d', { willReadFrequently: true });
    rc.translate(r.width / 2, r.height / 2);
    rc.rotate((rot * Math.PI) / 180);
    rc.drawImage(c, -w / 2, -h / 2);
    rc.setTransform(1, 0, 0, 1, 0, 0);
    return r;
  }

  // ---------------- zoom (whole-photo view) ----------------
  // Like Photoshop: Ctrl (or Alt) + wheel zooms around the pointer, the wheel scrolls, Space + drag or a plain
  // drag moves around, Ctrl + / Ctrl - zoom in steps, Ctrl+0 fits, Ctrl+1 shows real pixels (100 %).
  let zoom = null;                    // null = fit to the screen; else device pixels per pixel of the saved photo
  let zoomCx = 0.5, zoomCy = 0.5;     // centre of the view, as fractions of the shown picture
  let viewRect = { x: 0, y: 0, w: 1, h: 1 };   // part of the picture the canvas shows now (fractions)
  let fullCache = null;               // the whole picture at full size, so moving around is just a copy
  const ZOOM_MAX = 16, ZOOM_STEPS = [0.125, 0.25, 0.333, 0.5, 0.667, 1, 1.5, 2, 3, 4, 6, 8, 12, 16];

  // size of the shown picture (cropped, rotated, at output size), of the room on screen, and the fit zoom
  function zoomInfo() {
    const p = current;
    if (!p || !p.w) return null;
    // (comparing while zoomed shows the same crop of the original, so the crop always counts here)
    const ks = outputScale(p, p.w, p.h), c = cropRect(p, p.w, p.h);
    const [ow, oh] = frameDims(c.w * ks, c.h * ks, rotOf(p));
    const st = $('#stage').getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const sw = Math.max(1, (st.width - 28) * dpr), sh = Math.max(1, (st.height - 28) * dpr);
    return { ow, oh, sw, sh, fit: Math.min(sw / ow, sh / oh, 1), st, dpr };
  }
  const zoomed = () => zoom != null && view === 'fit';

  // keep the view inside the picture (or centred when the picture is smaller than the screen)
  function clampCentre(info) {
    const vw = Math.min(1, info.sw / zoom / info.ow), vh = Math.min(1, info.sh / zoom / info.oh);
    zoomCx = vw >= 1 ? 0.5 : Math.min(1 - vw / 2, Math.max(vw / 2, zoomCx));
    zoomCy = vh >= 1 ? 0.5 : Math.min(1 - vh / 2, Math.max(vh / 2, zoomCy));
  }

  // zoom to z, keeping the picture point under (clientX, clientY) where it is (the stage centre by default)
  function setZoom(z, clientX, clientY) {
    if (view !== 'fit') $('.seg-btn[data-view=fit]').click();
    const info = zoomInfo();
    if (!info) return;
    const cur = zoom || info.fit;
    z = Math.min(ZOOM_MAX, Math.max(info.fit, z));
    const cx = info.st.left + info.st.width / 2, cy = info.st.top + info.st.height / 2;
    const dx = ((clientX == null ? cx : clientX) - cx) * info.dpr, dy = ((clientY == null ? cy : clientY) - cy) * info.dpr;
    // picture point under the pointer, in output pixels
    const zx0 = zoom ? zoomCx : 0.5, zy0 = zoom ? zoomCy : 0.5;
    const px = zx0 * info.ow + dx / cur, py = zy0 * info.oh + dy / cur;
    if (z <= info.fit * 1.001) {
      zoom = null; zoomCx = zoomCy = 0.5;
    } else {
      zoom = z;
      zoomCx = (px - dx / z) / info.ow; zoomCy = (py - dy / z) / info.oh;
      clampCentre(info);
    }
    syncZoomUi();
    schedulePreview(0);
  }
  function zoomStep(dir, clientX, clientY) {
    const info = zoomInfo();
    if (!info) return;
    const cur = zoom || info.fit;
    const next = dir > 0 ? ZOOM_STEPS.find((v) => v > cur * 1.01) : [...ZOOM_STEPS].reverse().find((v) => v < cur * 0.99);
    setZoom(next == null ? (dir > 0 ? ZOOM_MAX : info.fit) : next, clientX, clientY);
  }
  // move the view by (dx, dy) screen pixels
  function pan(dx, dy) {
    const info = zoomInfo();
    if (!info || !zoom) return;
    zoomCx += (dx * info.dpr) / zoom / info.ow;
    zoomCy += (dy * info.dpr) / zoom / info.oh;
    clampCentre(info);
    schedulePreview(0);
  }

  function syncZoomUi() {
    const b = $('#zoomBtn');
    b.textContent = zoomed() ? Math.round(zoom * 100) + '%' : 'Fit';
    b.disabled = !current;
    $('#preview').classList.toggle('zoomed', zoomed());
  }

  // the whole shown picture at output size (or the original, when comparing), kept while only the view moves.
  // sub: where the shown picture lies in it (the original isn't cropped, so it shows the same crop for the same view)
  function fullPicture(p, bmp) {
    const key = JSON.stringify([p.id, bmp.width, bmp.height, comparing, S.out.size, p.edit, p.eyes]);
    if (fullCache && fullCache.key === key) return fullCache;
    const c = renderBitmap(p, bmp, 1, { original: comparing, cache: true }).canvas;
    let sub = { x: 0, y: 0, w: c.width, h: c.height };
    if (comparing) {
      const k = outputScale(p, bmp.width, bmp.height), w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
      sub = rotRect(cropRect(p, w, h), w, h, rotOf(p));
    }
    fullCache = { key, canvas: c, sub };
    return fullCache;
  }

  let panning = null, spaceHeld = false;   // panning: last pointer position while dragging the view
  function bindZoom() {
    const stage = $('#stage'), c = $('#preview');
    stage.addEventListener('wheel', (e) => {
      if (!current || !current.w) return;
      if (e.ctrlKey || e.metaKey || e.altKey) {
        // (a trackpad pinch also arrives as Ctrl + wheel)
        e.preventDefault();
        const info = zoomInfo();
        if (!info) return;
        const d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
        setZoom((zoom || info.fit) * Math.exp(-Math.max(-300, Math.min(300, d)) * 0.0025), e.clientX, e.clientY);
      } else if (zoomed()) {
        e.preventDefault();
        const k = e.deltaMode === 1 ? 33 : 1;
        if (e.shiftKey && !e.deltaX) pan(e.deltaY * k, 0); else pan(e.deltaX * k, e.deltaY * k);
      }
    }, { passive: false });
    // drag to move around: with Space held or the middle button always; a plain drag when nothing else uses it
    // (registered before the stamp and red-eye handlers, so it can take the pointer first)
    c.addEventListener('pointerdown', (e) => {
      if (!zoomed()) return;
      const plain = e.button === 0 && !canMark() && !overStamp(e);
      if (!(spaceHeld || e.button === 1 || plain)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      c.setPointerCapture(e.pointerId);
      panning = { x: e.clientX, y: e.clientY };
      syncStampCursor(e);
    });
    c.addEventListener('pointermove', (e) => {
      if (!panning) return;
      e.stopImmediatePropagation();
      pan(panning.x - e.clientX, panning.y - e.clientY);
      panning = { x: e.clientX, y: e.clientY };
    });
    const end = (e) => { if (!panning) return; e.stopImmediatePropagation(); panning = null; syncStampCursor(e); };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    // double click: fit <-> 100 % at the pointer
    c.addEventListener('dblclick', (e) => {
      if (canMark() || view !== 'fit') return;
      if (zoomed()) setZoom(0); else setZoom(1, e.clientX, e.clientY);
    });
    $('#zoomBtn').addEventListener('click', () => (zoomed() ? setZoom(0) : setZoom(1)));
    // Ctrl/Cmd + / - / 0 / 1, before the browser zooms the page
    document.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || !current) return;
      const k = e.key;
      if (k === '+' || k === '=') zoomStep(1);
      else if (k === '-' || k === '_') zoomStep(-1);
      else if (k === '0') setZoom(0);
      else if (k === '1') setZoom(1);
      else return;
      e.preventDefault();
    });
    // Space: hold it to drag the view (while zoomed in)
    document.addEventListener('keydown', (e) => {
      if (e.key !== ' ' || !zoomed() || (e.target.closest && e.target.closest('input, select, textarea, button'))) return;
      e.preventDefault();
      if (!spaceHeld) { spaceHeld = true; syncStampCursor(); }
    });
    document.addEventListener('keyup', (e) => { if (e.key === ' ' && spaceHeld) { spaceHeld = false; syncStampCursor(); } });
  }

  // ---------------- preview ----------------
  let previewTimer = null, previewToken = 0;
  function schedulePreview(delay = 120) {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(drawPreview, delay);
  }

  async function drawPreview() {
    const canvas = $('#preview');
    $('#stageEmpty').hidden = !!current;
    canvas.hidden = !current;
    if (!current) return;
    const token = ++previewToken;
    $('#busy').hidden = false;
    try {
      const p = current;
      const bmp = await bitmapFor(p);
      if (token !== previewToken) return;
      const stage = $('#stage').getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const rot = rotOf(p);
      let out;
      if (view === 'stamp') {
        // full resolution, then show the stamp area as large as fits (never above 1:1)
        const full = renderBitmap(p, bmp, 1, { original: comparing, cache: true }).canvas;
        const W = full.width, H = full.height;
        const k0 = outputScale(p, bmp.width, bmp.height);
        const w0 = Math.round(bmp.width * k0), h0 = Math.round(bmp.height * k0);   // uncropped frame
        const cr = comparing ? { x: 0, y: 0, w: w0, h: h0 } : cropRect(p, w0, h0);
        const d = newDate(p);
        let box;
        if (!comparing && (p.edit.stamp.action === 'add' || (p.edit.stamp.action === 'replace' && p.hasStamp)) && d != null) {
          // frame the new stamp wherever it was drawn, at any size
          const sr = stampRot(p), [bw, bh] = frameDims(W, H, sr);
          const b = Stamp.bounds(bw, bh, d, stampOpts(p, w0, h0)), mb = Math.round(60 * b.s);
          box = rotRect({ x: b.x - mb, y: b.y - mb, w: b.w + 2 * mb, h: b.h + 2 * mb }, bw, bh, sr);
        } else {
          // the old stamp lives on the uncropped camera frame
          const R = Stamp.stampRegion(w0, h0), m = Math.round(60 * R.s);
          box = rotRect({ x: R.x0 - m - cr.x, y: R.y0 - m - cr.y, w: R.x1 - R.x0 + 2 * m, h: R.y1 - R.y0 + 2 * m }, cr.w, cr.h, rot);
        }
        let x = Math.round(box.x), y = Math.round(box.y), cw = Math.round(box.w), ch = Math.round(box.h);
        cw = Math.min(W, cw); ch = Math.min(H, ch);
        x = Math.max(0, Math.min(W - cw, x)); y = Math.max(0, Math.min(H - ch, y));
        const k = Math.min(1, ((stage.width - 28) * dpr) / cw, ((stage.height - 28) * dpr) / ch);
        out = document.createElement('canvas');
        out.width = Math.round(cw * k); out.height = Math.round(ch * k);
        const octx = out.getContext('2d');
        octx.imageSmoothingQuality = 'high';
        octx.drawImage(full, x, y, cw, ch, 0, 0, out.width, out.height);
        canvas.style.width = out.width / dpr + 'px';
        canvas.style.height = out.height / dpr + 'px';
      } else if (zoomed()) {
        // zoomed in: the part of the full-size picture around the view centre, at the zoom level
        const info = zoomInfo();
        if (!info || zoom <= info.fit * 1.001) { zoom = null; syncZoomUi(); return drawPreview(); }
        if (!fullCache) await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));   // let the spinner show
        if (token !== previewToken) return;
        clampCentre(info);
        const { canvas: full, sub } = fullPicture(p, bmp);
        const vw = Math.min(sub.w, info.sw / zoom), vh = Math.min(sub.h, info.sh / zoom);
        const x0 = Math.min(sub.w - vw, Math.max(0, zoomCx * sub.w - vw / 2)), y0 = Math.min(sub.h - vh, Math.max(0, zoomCy * sub.h - vh / 2));
        out = document.createElement('canvas');
        out.width = Math.max(1, Math.round(vw * zoom)); out.height = Math.max(1, Math.round(vh * zoom));
        const octx = out.getContext('2d');
        // real pixels from 200 % on, like Photoshop; smooth below
        octx.imageSmoothingEnabled = zoom < 2;
        octx.imageSmoothingQuality = 'high';
        octx.drawImage(full, sub.x + x0, sub.y + y0, vw, vh, 0, 0, out.width, out.height);
        viewRect = { x: x0 / sub.w, y: y0 / sub.h, w: vw / sub.w, h: vh / sub.h };
        canvas.style.width = out.width / dpr + 'px';
        canvas.style.height = out.height / dpr + 'px';
      } else {
        // fit = scale from the full-size photo to the screen; output is cropped and rotated
        viewRect = { x: 0, y: 0, w: 1, h: 1 };
        const ks = outputScale(p, bmp.width, bmp.height);
        const c = comparing ? { w: bmp.width, h: bmp.height } : cropRect(p, bmp.width, bmp.height);
        const [ow, oh] = frameDims(c.w * ks, c.h * ks, rot);
        const fit = Math.min((stage.width - 28) * dpr / ow, (stage.height - 28) * dpr / oh, 1) * ks;
        const k = Math.min(1, fit / outputScale(p, bmp.width, bmp.height));
        out = renderBitmap(p, bmp, k, { original: comparing, cache: true }).canvas;
        canvas.style.width = ''; canvas.style.height = '';
        if (k < 1) fullCache = null;   // a full-size picture is only kept while zoomed in
      }
      if (token !== previewToken) return;
      canvas.width = out.width; canvas.height = out.height;
      canvas.getContext('2d').drawImage(out, 0, 0);
      drawEyeMarks(canvas);
      updateMeta();
    } catch (e) {
      console.error(e);
    } finally {
      if (token === previewToken) $('#busy').hidden = true;
    }
  }

  function updateMeta() {
    const p = current;
    if (!p) { $('#meta').textContent = ''; return; }
    const d0 = p.date, d1 = newDate(p);
    const src = p.dateSrc === 'exif' ? '' : ' <span title="No EXIF date: using the file date">(file date)</span>';
    let html = `<b>${esc(p.name)}</b>${p.w ? ` · ${p.w}×${p.h}` : ''} · ${fmtDate(d0, true)}${src}`;
    if (d1 !== d0) html += ` → <span class="new">${fmtDate(d1, true)}</span>`;
    $('#meta').innerHTML = html;
    // contextual hints
    const st = $('#stHint');
    st.classList.remove('warn');
    if ((p.edit.stamp.action === 'replace' || p.edit.stamp.action === 'remove') && p.hasStamp === false) {
      st.textContent = 'No camera stamp found on this photo, so there is nothing to replace or remove.';
      st.classList.add('warn');
    } else if (p.edit.stamp.action === 'add' && p.hasStamp) {
      st.textContent = 'This photo already has a stamp. Use “Replace existing stamp” to avoid two dates.';
      st.classList.add('warn');
    } else if (p.edit.stamp.action === 'add') {
      st.textContent = 'Drag the stamp on the photo (whole-photo view) to move it. Pick a position to go back to a preset spot.';
    } else {
      st.textContent = 'Uses the camera’s own digits, taken from real Samsung ES70 photos. Removing a stamp rebuilds the background from its surroundings: it looks best on plain areas.';
    }
    $('#outHint').textContent = needsPixels() ? 'This photo is re-encoded as JPEG. EXIF data (with the new date) is kept.'
      : d1 !== d0 ? 'Only the date changes on this photo: it is saved losslessly (image data untouched).' : '';
  }

  // ---------------- export ----------------
  function canvasBytes(canvas, q) {
    return new Promise((res, rej) => canvas.toBlob((b) => (b ? b.arrayBuffer().then((a) => res(new Uint8Array(a))) : rej(new Error('encode failed'))), 'image/jpeg', q));
  }

  function outName(p) {
    if (S.out.name === 'suffix') return p.name.replace(/(\.[^.]+)$/, '_edit$1');
    return p.name;
  }

  async function processForExport(p) {
    if (p.edit.redeye.auto && !p.eyesScanned) await autoScan(p);
    const bytes = new Uint8Array(await p.file.arrayBuffer());
    const info = Exif.read(bytes);
    const d = newDate(p);
    const dateChanged = d !== p.date || (info.date == null && p.edit.date.mode !== 'keep');
    const bmp = await createImageBitmap(p.file);
    try {
      if (!needsPixelsFor(p, bmp.width, bmp.height)) {
        return { data: dateChanged ? Exif.rewriteDatesOnly(bytes, info, d) : bytes, date: d, lossless: true };
      }
      const { canvas } = renderBitmap(p, bmp, 1);
      const jpeg = await canvasBytes(canvas, S.out.quality / 100);
      const scaled = (L, q) => {
        const c = document.createElement('canvas');
        const k = L / Math.max(canvas.width, canvas.height);
        c.width = Math.round(canvas.width * k); c.height = Math.round(canvas.height * k);
        const ctx = c.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(canvas, 0, 0, c.width, c.height);
        return canvasBytes(c, q);
      };
      // fresh 160x120-ish EXIF thumbnail so viewers don't show the old picture; it must fit in the 64 KB EXIF block
      let thumb = null;
      const room = Exif.thumbRoom(info);
      for (const q of [0.85, 0.7, 0.5, 0.3]) {
        if (!room) break;
        const t = await scaled(160, q);
        if (t.length <= room) { thumb = t; break; }
      }
      // 640x480 playback preview, so the camera can browse the edited photo quickly
      const screennail = info.mpf ? await scaled(640, 0.9) : null;
      const data = Exif.transplant(jpeg, bytes, info, {
        date: dateChanged || info.date == null ? d : null, width: canvas.width, height: canvas.height, resetOrientation: true, thumb, screennail,
      });
      return { data, date: d, lossless: false };
    } finally {
      bmp.close && bmp.close();
    }
  }

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }

  function progress(show, text, frac) {
    $('#progress').hidden = !show;
    if (text != null) $('#progText').textContent = text;
    if (frac != null) $('#progBar').style.width = Math.round(frac * 100) + '%';
  }

  const zipDate = (t) => { const d = new Date(t); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()); };

  async function saveOne() {
    if (!current) return;
    progress(true, `Processing ${current.name}…`, 0.3);
    try {
      const r = await processForExport(current);
      download(new Blob([r.data], { type: 'image/jpeg' }), outName(current));
    } catch (e) {
      alert('Could not process this photo: ' + e.message);
    } finally {
      progress(false);
    }
  }

  // ZIPs are built in memory, so big batches are split into parts to keep the tab from running out of it
  const ZIP_PART_BYTES = 400 * 1024 * 1024;

  async function fileExists(dir, name) {
    try { await dir.getFileHandle(name); return true; } catch (e) {
      if (e.name === 'NotFoundError') return false;
      if (e.name === 'TypeMismatchError') return true;   // a folder with that name
      throw e;
    }
  }
  // Some photos are already in the chosen folder, maybe the originals: 'keep' (both) or 'replace'; anything else is a no.
  function askReplace(n, total, folder) {
    const d = $('#askReplace');
    $('#askTitle').textContent = total === 1 ? `This photo is already in “${folder}”`
      : `${n} of ${total} photos ${n === 1 ? 'is' : 'are'} already in “${folder}”`;
    d.returnValue = '';   // forget the answer of the last time
    d.showModal();
    return new Promise((res) => d.addEventListener('close', () => res(d.returnValue), { once: true }));
  }

  async function saveMany(list) {
    if (!list.length) return;
    cancelled = false;
    const toDir = $('#useDir').checked && window.showDirectoryPicker;
    let dirHandle = null;
    if (toDir) {
      try { dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' }); } catch (e) { return; }
    }
    let keepBoth = false;
    if (toDir) {
      let n = 0;
      try {
        for (const p of list) if (await fileExists(dirHandle, outName(p))) n++;
      } catch (e) { alert('This folder could not be read. Nothing was saved.'); return; }
      if (n) {
        const answer = await askReplace(n, list.length, dirHandle.name);
        if (answer !== 'keep' && answer !== 'replace') return;   // cancelled, or closed in any other way
        keepBoth = answer === 'keep';
      }
    }
    // photos from different folders can share a name (100PHOTO/SAM_0001.JPG, 101PHOTO/SAM_0001.JPG)
    const used = new Set();
    const uniqueName = async (n) => {
      let name = n, i = 2;
      while (used.has(name.toLowerCase()) || (toDir && (keepBoth || name !== n) && await fileExists(dirHandle, name))) name = n.replace(/(\.[^.]+)$/, `_${i++}$1`);
      used.add(name.toLowerCase());
      return name;
    };
    const stamp = new Date().toISOString().slice(0, 10);
    let zip = toDir ? null : new JSZip(), zipBytes = 0, part = 0;
    const flush = async (last) => {
      if (!zip || !zipBytes) return;
      part++;
      progress(true, `Packing ZIP${part > 1 || !last ? ` (part ${part})` : ''}…`, null);
      const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      download(blob, part > 1 || !last ? `samsung-photos-${stamp}-part${part}.zip` : `samsung-photos-${stamp}.zip`);
      zip = new JSZip(); zipBytes = 0;
    };
    const failed = [];
    let done = 0;
    for (const p of list) {
      if (cancelled) break;
      progress(true, `Processing ${p.name} (${done + 1}/${list.length})…`, done / list.length);
      try {
        const r = await processForExport(p);
        const name = await uniqueName(outName(p));
        if (toDir) {
          const fh = await dirHandle.getFileHandle(name, { create: true });
          const w = await fh.createWritable();
          await w.write(r.data);
          await w.close();
        } else {
          if (zipBytes && zipBytes + r.data.length > ZIP_PART_BYTES) await flush(false);
          zip.file(name, r.data, { date: r.date != null ? zipDate(r.date) : new Date(), binary: true });
          zipBytes += r.data.length;
        }
      } catch (e) {
        failed.push(p.name);
      }
      done++;
    }
    if (!toDir && !cancelled) { progress(true, null, 1); await flush(part === 0); }
    progress(false);
    if (failed.length) alert(`These photos could not be processed:\n${failed.join('\n')}`);
  }

  // ---------------- drag the new stamp on the whole-photo view ----------------
  const canDragStamp = () => !marking && view === 'fit' && !comparing && current && current.edit.stamp.action === 'add' && targets().includes(current) && newDate(current) != null;

  // pointer position in pixels of the frame the stamp is drawn on (the camera frame when it turns with the photo)
  function canvasPoint(e) {
    const c = $('#preview'), sr = stampRot(current);
    const [u, v] = unrotFrac(...picPoint(e), sr);
    const [W, H] = frameDims(c.width / viewRect.w, c.height / viewRect.h, sr);
    return { x: u * W, y: v * H, W, H };
  }
  // pointer -> fractions of the shown picture (the canvas may show only part of it when zoomed in)
  function picPoint(e) {
    const r = $('#preview').getBoundingClientRect();
    return [viewRect.x + ((e.clientX - r.left) / r.width) * viewRect.w, viewRect.y + ((e.clientY - r.top) / r.height) * viewRect.h];
  }
  function stampBox(W, H) {
    const p = current;
    const b = Stamp.bounds(W, H, newDate(p), stampOpts(p, p.w || 4000, p.h || 3000)), m = Math.max(6, 20 * b.s);
    return { x0: b.x - m, y0: b.y - m, x1: b.x + b.w + m, y1: b.y + b.h + m, cx: b.x + b.w / 2, cy: b.y + b.h / 2 };
  }
  function overStamp(e) {
    if (!canDragStamp()) return null;
    const p = canvasPoint(e), b = stampBox(p.W, p.H);
    return p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1 ? { p, b } : null;
  }
  function syncStampCursor(e) {
    $('#preview').style.cursor = drag || panning ? 'grabbing' : e && overStamp(e) ? 'grab'
      : zoomed() && (spaceHeld || !marking) ? 'grab' : '';
  }
  let dragId = 0;   // one undo step per drag
  const setStampPos = (cx, cy) => edit({ stamp: { position: 'custom', cx, cy } }, 'drag' + dragId, true);

  let drag = null;   // {dx, dy}: grab point relative to the stamp centre, in fractions
  function bindStampDrag() {
    const c = $('#preview');
    c.addEventListener('pointerdown', (e) => {
      const hit = overStamp(e);
      if (!hit) return;
      e.preventDefault();
      c.setPointerCapture(e.pointerId);
      const { p, b } = hit;
      drag = { dx: (p.x - b.cx) / p.W, dy: (p.y - b.cy) / p.H };
      // start from wherever the stamp is now (camera spot or a corner)
      dragId++;
      setStampPos(b.cx / p.W, b.cy / p.H);
      syncStampCursor(e);
    });
    c.addEventListener('pointermove', (e) => {
      if (!drag) { syncStampCursor(e); return; }
      const p = canvasPoint(e);
      setStampPos(Math.min(1, Math.max(0, p.x / p.W - drag.dx)), Math.min(1, Math.max(0, p.y / p.H - drag.dy)));
      schedulePreview(0);   // cheap: the cached base is reused, only the stamp is redrawn
    });
    const end = (e) => {
      if (!drag) return;
      drag = null;
      syncStampCursor(e);
      changed();
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
  }

  // ---------------- red eyes by hand ----------------
  let marking = false, markDrag = null, reMsg = '';

  // point as a fraction (u,v) of the unrotated frame -> fraction (a,b) of the picture rotated by rot
  function rotFrac(u, v, rot) {
    if (rot === 90) return [1 - v, u];
    if (rot === 180) return [1 - u, 1 - v];
    if (rot === 270) return [v, 1 - u];
    return [u, v];
  }
  // pointer on the whole-photo preview -> fractions of the uncropped camera frame, and frame px per CSS px
  function previewToFrame(e) {
    const c = $('#preview'), b = c.getBoundingClientRect(), p = current, rot = rotOf(p);
    const W = p.w, H = p.h, cr = cropRect(p, W, H);
    const [u, v] = unrotFrac(...picPoint(e), rot);
    const shownW = rot === 90 || rot === 270 ? cr.h : cr.w;
    return { x: (cr.x + u * cr.w) / W, y: (cr.y + v * cr.h) / H, k: (shownW * viewRect.w) / b.width };
  }
  // fractions of the camera frame -> pixels of the preview canvas, and canvas px per frame px
  function frameToPreview(fx, fy) {
    const c = $('#preview'), p = current, rot = rotOf(p);
    const W = p.w, H = p.h, cr = cropRect(p, W, H);
    const [a, b] = rotFrac((fx * W - cr.x) / cr.w, (fy * H - cr.y) / cr.h, rot);
    const shownW = rot === 90 || rot === 270 ? cr.h : cr.w;
    return { x: ((a - viewRect.x) / viewRect.w) * c.width, y: ((b - viewRect.y) / viewRect.h) * c.height, k: c.width / (shownW * viewRect.w) };
  }
  const canMark = () => marking && view === 'fit' && !comparing && current && current.w;

  // circles on the preview for the fixed eyes (and the one being drawn)
  function drawEyeMarks(canvas) {
    if (!canMark()) return;
    const ctx = canvas.getContext('2d'), dpr = window.devicePixelRatio || 1;
    const circle = (fx, fy, fr, dash) => {
      const q = frameToPreview(fx, fy), r = Math.max(4 * dpr, fr * current.w * q.k * 1.15);
      ctx.save();
      ctx.lineWidth = 1.5 * dpr;
      ctx.setLineDash(dash ? [4 * dpr, 3 * dpr] : []);
      ctx.strokeStyle = 'rgba(0,0,0,.6)';
      ctx.beginPath(); ctx.arc(q.x, q.y, r + dpr, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#ffff53';
      ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    };
    for (const e of current.eyes || []) circle(e.x, e.y, e.r, false);
    if (markDrag && markDrag.r) circle(markDrag.x, markDrag.y, markDrag.r, true);
  }

  function setMarking(on) {
    marking = !!on && !!current;
    markDrag = null; reMsg = '';
    $('#preview').classList.toggle('marking', marking);
    if (marking && view !== 'fit') $('.seg-btn[data-view=fit]').click();
    syncRedEyeUi();
    schedulePreview(0);
  }

  // a click: undo the eye under it, or find the pupil near it. A drag: a circle around the eye.
  async function markAt(pt, dragR) {
    const p = current, W = p.w, H = p.h;
    reMsg = '';
    if (!dragR) {
      const hit = (p.eyes || []).findIndex((e) => Math.hypot((e.x - pt.x) * W, (e.y - pt.y) * H) <= Math.max(e.r * W * 1.2, 8 * pt.k));
      if (hit >= 0) {
        pushUndo([p], { eyes: true });
        p.eyes = p.eyes.filter((_, i) => i !== hit);
        return true;
      }
    }
    const bmp = await bitmapFor(p);
    const x = pt.x * W, y = pt.y * H;
    // a click may land a little off the pupil: look within about 22 screen pixels of it
    const R = dragR ? dragR * W * 1.2 + 4 : Math.max(8, 22 * pt.k);
    const { img, x0, y0 } = patchAt(bmp, x, y, R + 4);
    let eye;
    if (dragR) {
      const found = RedEye.check(img, { x: x - x0, y: y - y0, r: dragR * W }, 'auto');
      eye = found && { x: pt.x, y: pt.y, r: dragR, kind: found.kind };
    } else {
      const l = RedEye.locate(img, x - x0, y - y0, R, 'auto');
      eye = l && { x: (x0 + l.x) / W, y: (y0 + l.y) / H, r: l.r / W, kind: l.kind };
    }
    if (!eye) {
      reMsg = dragR ? 'No red or glowing pupil inside that circle.' : 'No red or glowing pupil there. Click its centre, or drag a circle around the eye.';
      return false;
    }
    pushUndo([p], { eyes: true });
    p.eyes = (p.eyes || []).concat([eye]);
    return true;
  }

  function bindEyeMarking() {
    const c = $('#preview');
    c.addEventListener('pointerdown', (e) => {
      if (!canMark() || e.button !== 0) return;
      e.preventDefault();
      c.setPointerCapture(e.pointerId);
      const pt = previewToFrame(e);
      markDrag = { ...pt, sx: e.clientX, sy: e.clientY, r: 0 };
    });
    c.addEventListener('pointermove', (e) => {
      if (!markDrag) return;
      const d = Math.hypot(e.clientX - markDrag.sx, e.clientY - markDrag.sy);
      markDrag.r = d > 4 ? (d * markDrag.k) / current.w : 0;
      schedulePreview(0);
    });
    const end = async (e) => {
      if (!markDrag) return;
      const m = markDrag;
      markDrag = null;
      if (e.type === 'pointercancel') { schedulePreview(0); return; }
      const p = current;
      await markAt(m, m.r);
      updateTile(p);
      if (p === current) changed();
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
  }

  // find red eyes on the photos in scope
  async function findRedEyes() {
    const list = targets();
    if (!list.length) return;
    pushUndo(list, { eyes: true });
    finderError = null; reMsg = '';
    cancelled = false;
    const many = list.length > 1;
    let fixed = 0;
    try {
      for (let i = 0; i < list.length && !cancelled; i++) {
        if (many) progress(true, `Looking for red eyes on ${list[i].name} (${i + 1}/${list.length})…`, i / list.length);
        fixed += await scanPhoto(list[i]);
      }
      if (many) reMsg = `Fixed ${fixed} red eye${fixed === 1 ? '' : 's'} on ${list.length} photos.`;
    } catch (e) {
      finderError = e;
      console.error(e);
    } finally {
      if (many) progress(false);
      changed();
    }
  }

  function syncRedEyeUi() {
    const p = current, n = p && p.eyes ? p.eyes.length : 0;
    const ts = targets(), es = shownEdits(ts);
    showCheck('#reAuto', es, 'redeye', 'auto');
    showSlider('#reSize', '#reSizeOut', es, 'redeye', 'pupil', (v) => v + '%');
    showSlider('#reDark', '#reDarkOut', es, 'redeye', 'darken', (v) => v + '%');
    showCheck('#reCatch', es, 'redeye', 'catchlight');
    $('#reFind').disabled = !ts.length || eyeScans > 0;
    $('#reMark').disabled = !p;
    $('#reMark').setAttribute('aria-pressed', String(marking));
    $('#reClear').hidden = !ts.some(hasEyes);
    const h = $('#reHint');
    h.classList.toggle('warn', !!finderError || /^No /.test(reMsg));
    h.textContent = finderError ? `The face finder could not start (${finderError.message || finderError}). You can still fix eyes by hand.`
      : eyeScans && !EyeFinder.ready ? 'Loading the face finder (about 18 MB, only the first time)…'
      : eyeScans ? 'Looking for faces…'
      : reMsg ? reMsg
      : marking ? 'Click a red or glowing pupil to fix it, or drag a circle around the eye. Click a fixed eye to undo it. Esc when done.'
      : n ? `${n} eye${n === 1 ? '' : 's'} fixed on this photo.`
      : p && p.eyesScanned ? 'No red eyes found on this photo. Use “Fix by hand” for any the finder missed (or for pets).'
      : 'Finds the faces on a photo and rebuilds red pupils. Pets’ glowing eyes can be fixed by hand. Everything runs on this computer.';
  }

  // ---------------- controls ----------------
  // rotate the photos in scope
  function rotate(by) {
    if (current) edit((e) => ({ frame: { rotate: (e.frame.rotate + by + 360) % 360 } }));
  }

  const stMap = { '#stAction': 'action', '#stFormat': 'format', '#stContent': 'content', '#stClock': 'clock', '#stPos': 'position', '#stRot': 'onRotate' };

  function bindControls() {
    // date
    $$('input[name=dateMode]').forEach((r) => r.addEventListener('change', () => {
      edit({ date: r.value === 'keep' ? blankEdit().date : { mode: r.value } });
    }));
    for (const [id, key] of Object.entries(shiftMap)) {
      $(id).addEventListener('input', (e) => {
        typing = e.target;
        edit({ date: { mode: 'shift', [key]: parseInt(e.target.value, 10) || 0 } }, id);
        typing = null;
      });
    }
    $('#setDate').addEventListener('input', (e) => {
      const t = fromLocalInput(e.target.value), ref = refPhoto();
      if (t == null || !ref || ref.date == null) return;
      typing = e.target;
      edit({ date: { mode: 'set', ...splitDelta(t - ref.date) } }, 'setDate');
      typing = null;
    });

    // stamp
    for (const [id, key] of Object.entries(stMap)) {
      $(id).addEventListener('change', (e) => edit({ stamp: { [key]: e.target.value } }));
    }
    $('#stSize').addEventListener('input', (e) => edit({ stamp: { size: +e.target.value } }, 'stSize'));

    // red eye
    $('#reAuto').addEventListener('change', (e) => { edit({ redeye: { auto: e.target.checked } }); autoScan(current); });
    $('#reFind').addEventListener('click', findRedEyes);
    $('#reMark').addEventListener('click', () => setMarking(!marking));
    $('#reClear').addEventListener('click', () => {
      const list = targets().filter(hasEyes);
      pushUndo(list, { eyes: true });
      for (const p of list) { p.eyes = []; p.eyesScanned = true; }
      reMsg = '';
      changed();
    });
    $('#reSize').addEventListener('input', (e) => edit({ redeye: { pupil: +e.target.value } }, 'reSize'));
    $('#reDark').addEventListener('input', (e) => edit({ redeye: { darken: +e.target.value } }, 'reDark'));
    $('#reCatch').addEventListener('change', (e) => edit({ redeye: { catchlight: e.target.checked } }));

    // adjustments
    const chips = $('#presets');
    for (const [key, p] of Object.entries(Adjust.PRESETS)) {
      const b = document.createElement('button');
      b.className = 'chip'; b.textContent = p.label; b.dataset.preset = key;
      b.addEventListener('click', () => applyPreset(key));
      chips.appendChild(b);
    }
    $$('[data-adj]').forEach((el) => el.addEventListener(el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input', () => {
      const k = el.dataset.adj;
      const v = el.type === 'checkbox' ? el.checked : el.tagName === 'SELECT' ? el.value : +el.value;
      edit({ adjust: { [k]: v, preset: null } }, el.type === 'range' ? k : null);
    }));
    $('#adjReset').addEventListener('click', () => applyPreset('none'));

    // output
    $('#outSize').addEventListener('change', (e) => { S.out.size = e.target.value; changed(); });
    $('#outCrop').addEventListener('change', (e) => edit({ frame: { crop: e.target.value } }));
    $('#outQ').addEventListener('input', (e) => { S.out.quality = +e.target.value; $('#qOut').textContent = S.out.quality; persist(); });
    $('#outName').addEventListener('change', (e) => { S.out.name = e.target.value; persist(); });
    $('#rotL').addEventListener('click', () => rotate(-90));
    $('#rotR').addEventListener('click', () => rotate(90));
    if (window.showDirectoryPicker) $('#dirWrap').hidden = false;
    $('#resetAll').addEventListener('click', resetAll);

    // scope
    $$('.scope-btn').forEach((b) => b.addEventListener('click', () => setScope(b.dataset.scope)));
    $('#undo').addEventListener('click', undo);
    $('#remove').addEventListener('click', removePhotos);
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Delete' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.target.closest && e.target.closest('input[type=number], input[type=datetime-local]')) return;
      e.preventDefault();
      if (!drag && !markDrag && $('#progress').hidden) removePhotos();
    });
    $('#resetScope').addEventListener('click', resetScope);
    document.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return;
      if (e.target.closest && e.target.closest('input[type=number], input[type=datetime-local]')) return;   // the field's own undo
      e.preventDefault();
      if (!drag && $('#progress').hidden) undo();
    });

    // library
    for (const id of ['#pickFiles', '#pickFolder']) {
      $(id).addEventListener('change', (e) => {
        addFiles(e.target.files);
        e.target.value = '';
        e.target.blur();   // so that the keyboard shortcuts work right away
      });
    }
    $('#startAdd').addEventListener('click', () => $('#pickFiles').click());
    // a page opened from disk may not read its own files
    $('#trySample').hidden = !/^https?:$/.test(location.protocol);
    $('#trySample').addEventListener('click', addSample);
    $('#selAll').addEventListener('click', () => { photos.forEach((p) => { p.selected = true; updateTile(p); }); selectionChanged(); });
    $('#selNone').addEventListener('click', () => { photos.forEach((p) => { p.selected = false; updateTile(p); }); selectionChanged(); });
    $('#clearAll').addEventListener('click', () => {
      photos.forEach((p) => p.thumbUrl && p.thumbUrl.startsWith('blob:') && URL.revokeObjectURL(p.thumbUrl));
      photos.length = 0; current = null; bitmapCache = null; baseCache = null; fullCache = null;
      undoStack.length = 0;
      renderGrid(); syncUi(); updateButtons(); updateMeta(); drawPreview();
    });

    // drag & drop (files and folders)
    document.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dragging'); });
    document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
    document.addEventListener('drop', async (e) => {
      e.preventDefault();
      document.body.classList.remove('dragging');
      const { files, unread } = await droppedFiles(e.dataTransfer);
      await addFiles(files);
      if (unread.length) alert(`The browser could not read: ${unread.join(', ')}\nUse “Add folder” or “Add photos” instead.`);
    });

    // viewer
    $$('.seg-btn').forEach((b) => b.addEventListener('click', () => {
      view = b.dataset.view;
      $$('.seg-btn').forEach((x) => x.classList.toggle('on', x === b));
      $('#preview').classList.toggle('pixel', view === 'stamp');
      syncZoomUi();
      syncStampCursor();
      schedulePreview(0);
    }));
    bindZoom();
    bindEyeMarking();
    bindStampDrag();
    const cmp = $('#compare');
    const startCmp = () => { if (!comparing) { comparing = true; schedulePreview(0); } };
    const endCmp = () => { if (comparing) { comparing = false; schedulePreview(0); } };
    cmp.addEventListener('pointerdown', startCmp);
    cmp.addEventListener('pointerup', endCmp);
    cmp.addEventListener('pointerleave', endCmp);
    document.addEventListener('keydown', (e) => {
      if ((e.target.closest && e.target.closest('input, select, textarea')) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'c' || e.key === 'C') startCmp();
      if (!current) return;
      const i = photos.indexOf(current);
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); if (photos[i + 1]) setCurrent(photos[i + 1]); }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); if (photos[i - 1]) setCurrent(photos[i - 1]); }
      if (e.key === ' ' && !zoomed()) { e.preventDefault(); current.selected = !current.selected; updateTile(current); selectionChanged(); }
      if (e.key === 'r' || e.key === 'R') { e.preventDefault(); rotate(e.shiftKey ? -90 : 90); }
      if (e.key === 'e' || e.key === 'E') { e.preventDefault(); setMarking(!marking); }
      if (e.key === 'Escape' && marking) setMarking(false);
    });
    document.addEventListener('keyup', (e) => { if (e.key === 'c' || e.key === 'C') endCmp(); });
    window.addEventListener('resize', () => schedulePreview(200));
    // photos and their settings are gone after a reload: ask first (the browser shows its own text)
    window.addEventListener('beforeunload', (e) => {
      if (photos.every((p) => p.file.sample)) return;   // nothing of the visitor's own
      e.preventDefault();
      e.returnValue = true;   // older browsers
    });

    // export
    $('#saveOne').addEventListener('click', saveOne);
    $('#saveSel').addEventListener('click', () => saveMany(photos.filter((p) => p.selected)));
    $('#saveAll').addEventListener('click', () => saveMany(photos.slice()));
    $('#askReplace').addEventListener('click', (e) => { if (e.target.value) $('#askReplace').close(e.target.value); });
    $('#askReplace').addEventListener('keydown', (e) => e.stopPropagation());   // no app shortcuts meanwhile
    $('#progCancel').addEventListener('click', () => { cancelled = true; $('#progText').textContent = 'Cancelling…'; });
  }

  // Files in a drop, folders included. When the page is opened straight from disk (file://) Chrome refuses to
  // read anything through webkitGetAsEntry, so plain files are taken directly and folders through a handle.
  async function droppedFiles(dt) {
    // everything has to be asked for before the first await: the drop's data is gone after it
    const items = Array.from(dt.items || []).filter((i) => i.kind === 'file').map((i) => ({
      file: i.getAsFile(),
      entry: i.webkitGetAsEntry ? i.webkitGetAsEntry() : null,
      handle: i.getAsFileSystemHandle ? i.getAsFileSystemHandle().catch(() => null) : null,
    }));
    if (!items.length) return { files: Array.from(dt.files), unread: [] };
    const files = [], unread = [];
    for (const { file, entry, handle } of items) {
      if (!entry || !entry.isDirectory) { if (file) files.push(file); continue; }
      try {
        const h = await handle;
        files.push(...(h ? await filesInHandle(h) : await filesInEntry(entry)));
      } catch (e) {
        unread.push(entry.name);
      }
    }
    return { files, unread };
  }
  async function filesInHandle(dir) {
    const out = [];
    for await (const h of dir.values()) {
      if (h.kind === 'directory') out.push(...await filesInHandle(h)); else out.push(await h.getFile());
    }
    return out;
  }
  async function filesInEntry(entry) {
    if (entry.isFile) return [await new Promise((res, rej) => entry.file(res, rej))];
    const out = [], reader = entry.createReader();
    for (;;) {
      const batch = await new Promise((res, rej) => reader.readEntries(res, rej));   // comes in batches of 100
      if (!batch.length) return out;
      for (const e of batch) out.push(...await filesInEntry(e));
    }
  }

  // ---------------- panel: shows the settings of the photos in scope ----------------
  const shiftMap = { '#shDays': 'days', '#shHours': 'hours', '#shMin': 'minutes' };
  let typing = null;   // the field being typed in: its text is left alone

  // settings of the photos in scope, the reference photo's first
  function shownEdits(ts = targets()) {
    const ref = refPhoto(ts);
    return ref ? [ref.edit, ...ts.filter((p) => p !== ref).map((p) => p.edit)] : [base];
  }
  const isMixed = (es, group, key) => es.some((e) => e[group][key] !== es[0][group][key]);

  function showSelect(el, es, group, key) {
    const mixed = isMixed(es, group, key);
    let o = el.querySelector('option[value=mixed]');
    if (mixed && !o) {
      o = document.createElement('option');
      o.value = 'mixed'; o.textContent = 'Mixed'; o.hidden = true;
      el.prepend(o);
    } else if (!mixed && o) o.remove();
    el.value = mixed ? 'mixed' : es[0][group][key];
  }
  function showCheck(id, es, group, key) {
    const el = typeof id === 'string' ? $(id) : id;
    el.checked = !!es[0][group][key];
    el.indeterminate = isMixed(es, group, key);
  }
  function showSlider(id, outId, es, group, key, fmt) {
    $(id).value = es[0][group][key];
    $(outId).textContent = isMixed(es, group, key) ? 'Mixed' : fmt(es[0][group][key]);
  }

  function syncScopeUi(ts) {
    const nSel = photos.filter((p) => p.selected).length;
    $$('.scope-btn').forEach((b) => {
      const v = b.dataset.scope;
      b.setAttribute('aria-pressed', String(v === scope));
      if (v === 'selected') b.textContent = `Selected (${nSel})`;
      if (v === 'all') b.textContent = `All (${photos.length})`;
    });
    const none = photos.length > 0 && !ts.length, away = ts.length > 0 && !ts.includes(current);
    const h = $('#scopeHint');
    h.classList.toggle('warn', none || away);
    h.textContent = none ? 'No photos selected. Click the box on the photos you want to change.'
      : away ? 'The photo on screen is not selected, so it will not change.'
      : !photos.length ? 'Settings chosen now are used for the photos you add.'
      : scope === 'this' ? `Only ${current.name} changes.`
      : scope === 'selected' ? `Changes go to the ${ts.length} selected photo${ts.length > 1 ? 's' : ''}.`
      : 'Changes go to every photo.';
    $('#editTools').disabled = none;
    $('#undo').disabled = !undoStack.length;
    $('#remove').disabled = !removable().length;
    $('#remove').textContent = scope === 'selected' ? `Remove selected (${nSel})` : 'Remove photo';
    $('#resetScope').disabled = !ts.length;
  }

  function syncDateUi(ts, es) {
    const mode = isMixed(es, 'date', 'mode') ? null : es[0].date.mode;
    $$('input[name=dateMode]').forEach((r) => { r.checked = r.value === mode; });
    $('#shiftBox').hidden = mode !== 'shift';
    $('#setBox').hidden = mode !== 'set';
    for (const [id, key] of Object.entries(shiftMap)) {
      if (typing === $(id)) continue;
      const mixed = isMixed(es, 'date', key);
      $(id).value = mixed ? '' : es[0].date[key];
      $(id).placeholder = mixed ? 'Mixed' : '';
    }
    const ref = refPhoto(ts);
    if (typing !== $('#setDate')) $('#setDate').value = ref ? toLocalInput(newDate(ref)) : '';
    $('#setLabel').textContent = ref ? `${ref.name} was really taken on` : 'Real date of the photo';
    const d = delta(es[0]), others = ts.length - 1;
    $('#dateHint').textContent = mode === null ? 'These photos have different date settings. Pick one to use it on all of them.'
      : mode === 'keep' ? 'Fixing only the date is lossless: the image itself is not re-saved.'
      : es.some((e) => delta(e) !== d) ? 'These photos are moved by different amounts.' + (mode === 'set' ? ' A new date moves them all by the same amount.' : '')
      : mode === 'set' && others > 0 ? `The other ${others} photo${others > 1 ? 's move' : ' moves'} by the same amount (${fmtDelta(d)}).`
      : `Moved by ${fmtDelta(d)} from the original date.`;
  }

  function syncStampUi(ts, es) {
    const all = (f) => es.every((e) => f(e.stamp));
    const replacing = all((o) => o.action === 'replace');
    $('#stOpts').hidden = all((o) => o.action !== 'add' && o.action !== 'replace');
    $('#stClock').disabled = all((o) => o.content === 'date');
    for (const [id, key] of Object.entries(stMap)) showSelect($(id), es, 'stamp', key);
    showSlider('#stSize', '#stSizeOut', es, 'stamp', 'size', (v) => v + '%');
    // 'replace' always redraws the camera's own stamp
    $('#stPos').disabled = $('#stSize').disabled = replacing;
    if (replacing) { $('#stPos').value = 'camera'; $('#stSize').value = 100; $('#stSizeOut').textContent = '100%'; }
    $('#stRotWrap').hidden = !ts.some((p) => rotOf(p));   // only matters on rotated photos
  }

  function applyPreset(key) {
    const adjust = { ...Adjust.DEFAULTS, ...Adjust.PRESETS[key], preset: key };
    delete adjust.label;
    edit({ adjust });
  }

  const adjFmt = { exposure: (v) => (v > 0 ? '+' : '') + v.toFixed(1) + ' EV', gamma: (v) => v.toFixed(2), saturation: (v) => Math.round(v * 100) + '%',
    denoise: (v) => ['Off', 'Low', 'Medium', 'High'][v] };
  function syncAdjustUi(es) {
    $$('[data-adj]').forEach((el) => {
      const k = el.dataset.adj;
      if (el.type === 'checkbox') showCheck(el, es, 'adjust', k);
      else if (el.tagName === 'SELECT') showSelect(el, es, 'adjust', k);
      else el.value = es[0].adjust[k];
    });
    $$('output[data-for]').forEach((o) => {
      const k = o.dataset.for, v = es[0].adjust[k];
      o.textContent = isMixed(es, 'adjust', k) ? 'Mixed' : adjFmt[k] ? adjFmt[k](v) : (v > 0 ? '+' : '') + v;
    });
    const preset = isMixed(es, 'adjust', 'preset') ? null : es[0].adjust.preset;
    $$('.chip').forEach((c) => c.classList.toggle('on', c.dataset.preset === preset));
  }

  // every control, from the photos in scope
  function syncUi() {
    const ts = targets(), es = shownEdits(ts);
    syncScopeUi(ts);
    syncDateUi(ts, es);
    syncStampUi(ts, es);
    syncAdjustUi(es);
    syncRedEyeUi();
    showSelect($('#outCrop'), es, 'frame', 'crop');
    $('#rotOut').textContent = isMixed(es, 'frame', 'rotate') ? 'Mixed' : es[0].frame.rotate + '°';
    for (const id of ['#rotL', '#rotR']) $(id).disabled = !ts.length;
    $('#outSize').value = S.out.size;
    $('#outQ').value = S.out.quality; $('#qOut').textContent = S.out.quality;
    $('#outName').value = S.out.name;
  }

  // take every change off some photos
  function clearEdits(list) {
    for (const p of list) { p.edit = blankEdit(); p.eyes = undefined; p.eyesScanned = false; }
    reMsg = ''; finderError = null;
  }
  function resetScope() {
    const ts = targets();
    pushUndo(ts, { eyes: true });
    clearEdits(ts);
    if (scope === 'all') base = blankEdit();
    changed();
  }
  function resetAll() {
    pushUndo(photos, { eyes: true, out: true });
    S = defaults();
    base = blankEdit();
    clearEdits(photos);
    setMarking(false);
    changed();
  }

  function changed() {
    persist();
    syncUi();
    photos.forEach(updateTile);
    updateMeta();
    schedulePreview();
  }

  bindControls();
  syncUi();
  updateButtons();
  drawPreview();

  // offline support (the hosted page keeps working without a connection once opened)
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline mode is optional */ });
  }

  // exposed for automated tests
  window.__es70 = { photos, get S() { return S; }, addFiles, processForExport, setCurrent, applyPreset, renderBitmap, bitmapFor, changed, rotate, resetAll, setScope, undo, scanPhoto, setMarking, setZoom,
    get zoom() { return zoom; }, get viewRect() { return viewRect; } };
})();
