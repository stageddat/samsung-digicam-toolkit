// End-to-end: load a photo through the real UI, change things, save, and check the saved file.
// The fixture is synthetic (a 4000x3000 gradient with camera-like EXIF dates), not a real photo.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(here, 'fixtures/SAM_0001.JPG');

globalThis.window = globalThis.window || {};
vm.runInThisContext(readFileSync(join(here, '../../js/exif.js'), 'utf8'));
const Exif = window.Exif;
const exifDate = (bytes) => Exif.read(bytes).date;

// fails the test on any uncaught error in the page
test.beforeEach(async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.errors = errors;
  await page.goto('index.html');
});
test.afterEach(async ({ page }) => { expect(page.errors).toEqual([]); });

async function load(page, files) {
  await page.setInputFiles('#pickFiles', files);
  await page.waitForFunction((n) => window.__es70 && __es70.photos.length === n
    && __es70.photos.every((p) => p.hasStamp !== null), Array.isArray(files) ? files.length : 1);
  await expect(page.locator('#preview')).toBeVisible();
}

const photo = (page, i = 0) => page.evaluate((i) => {
  const p = __es70.photos[i];
  return { w: p.w, h: p.h, hasStamp: p.hasStamp };
}, i);

// clicks a save button and returns the downloaded file's name and bytes
async function save(page, button = '#saveOne') {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click(button)]);
  return { name: dl.suggestedFilename(), bytes: new Uint8Array(readFileSync(await dl.path())) };
}

test('loads a photo and reads its date', async ({ page }) => {
  await load(page, FIXTURE);
  expect(await photo(page)).toEqual({ w: 4000, h: 3000, hasStamp: false });
  await expect(page.locator('#meta')).toContainText('SAM_0001.JPG');
  await expect(page.locator('#meta')).toContainText('01/01/2010 00:14:00');
});

test('setting the date rewrites the EXIF date without touching the picture', async ({ page }) => {
  await load(page, FIXTURE);
  await page.check('input[name=dateMode][value=set]');
  await page.fill('#setDate', '2025-06-14T21:08:00');
  await expect(page.locator('#meta .new')).toContainText('14/06/2025 21:08:00');

  const out = await save(page);
  expect(exifDate(out.bytes)).toBe(Exif.parseExifDate('2025:06:14 21:08:00'));
  // lossless: same size as the original, only header bytes differ
  const src = readFileSync(FIXTURE);
  expect(out.bytes.length).toBe(src.length);
  const tail = 50_000;
  expect(Buffer.from(out.bytes.subarray(-tail)).equals(src.subarray(-tail))).toBe(true);
});

test('a stamp that is added is found again, and removing it leaves no stamp', async ({ page }) => {
  await load(page, FIXTURE);
  await page.selectOption('#stAction', 'add');
  const stamped = await save(page);

  await page.click('#clearAll');
  await load(page, { name: 'stamped.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(stamped.bytes) });
  expect((await photo(page)).hasStamp).toBe(true);

  await page.selectOption('#stAction', 'remove');
  const clean = await save(page);
  await page.click('#clearAll');
  await load(page, { name: 'clean.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(clean.bytes) });
  expect((await photo(page)).hasStamp).toBe(false);
});

test('rotating with R turns the saved picture', async ({ page }) => {
  await load(page, FIXTURE);
  await page.locator('body').press('r');
  const out = await save(page);

  await page.click('#clearAll');
  await load(page, { name: 'rotated.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(out.bytes) });
  const p = await photo(page);
  expect([p.w, p.h]).toEqual([3000, 4000]);
});

test('saving several photos gives one ZIP', async ({ page }) => {
  const src = readFileSync(FIXTURE);
  await load(page, [
    { name: 'SAM_0001.JPG', mimeType: 'image/jpeg', buffer: src },
    { name: 'SAM_0002.JPG', mimeType: 'image/jpeg', buffer: Buffer.concat([src, Buffer.from([0])]) },
  ]);
  await page.click('#selAll');
  const out = await save(page, '#saveSel');
  expect(out.name).toMatch(/\.zip$/);
  expect([...out.bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);   // "PK\3\4"
});

test('the sample photo has a wrong date and stamp, and both can be fixed', async ({ page }) => {
  await page.click('#trySample');
  await page.waitForFunction(() => __es70.photos.length === 1 && __es70.photos[0].hasStamp !== null);
  expect((await photo(page)).hasStamp).toBe(true);
  await expect(page.locator('#stageEmpty')).toBeHidden();
  await page.check('input[name=dateMode][value=set]');
  await page.fill('#setDate', '2025-06-14T21:08:00');
  await page.selectOption('#stAction', 'replace');
  const { bytes } = await save(page);
  expect(new Date(exifDate(bytes)).toISOString().slice(0, 16)).toBe('2025-06-14T21:08');
});

for (const key of ['Enter', 'Space']) test(`photos can be added with the keyboard (${key})`, async ({ page }) => {
  const picked = page.waitForEvent('filechooser');   // before Tab: Enter opens the picker at once
  await page.keyboard.press('Tab');
  await expect(page.locator('#pickFiles')).toBeFocused();
  await page.keyboard.press(key);
  const chooser = await picked;
  await chooser.setFiles(FIXTURE);
  await page.waitForFunction(() => __es70.photos.length === 1 && __es70.photos[0].hasStamp !== null);
  await page.keyboard.press('Delete');   // shortcuts work right after picking
  await expect.poll(() => page.evaluate(() => __es70.photos.length)).toBe(0);
});

test('on a phone the page starts with what it does, and the download bar comes with the photos', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await page.locator('h1').boundingBox()).y).toBeLessThan(200);
  await expect(page.locator('#saveAll')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.click('#trySample');
  await expect(page.locator('#saveAll')).toBeVisible();
  await expect(page.locator('#library')).toBeVisible();
});

// A real (browser-private) folder stands in for the one the user picks.
async function saveIntoFolder(page, existing) {
  await page.evaluate(async (existing) => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('photos', { create: true });
    for (const [name, text] of Object.entries(existing)) {
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await w.write(text); await w.close();
    }
    window.showDirectoryPicker = async () => dir;
  }, existing);
  await page.evaluate(() => { document.querySelector('#useDir').checked = true; });
  await page.click('#saveAll');
}
const folder = (page) => page.evaluate(async () => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('photos');
  const out = {};
  for await (const [name, h] of dir.entries()) { const f = await h.getFile(); out[name] = f.size < 100 ? await f.text() : 'photo'; }
  return out;
});
const ORIGINALS = { 'SAM_0001.JPG': 'original', 'SAM_0001_2.JPG': 'other' };

test('saving into a folder: an empty one is not asked about', async ({ page }) => {
  await load(page, FIXTURE);
  await saveIntoFolder(page, {});
  await expect.poll(() => folder(page)).toEqual({ 'SAM_0001.JPG': 'photo' });
  await expect(page.locator('#askReplace')).toBeHidden();
});

for (const [how, act, want] of [
  ['Keep both leaves every file as it was', (page) => page.click('#askReplace button[value=keep]'), { ...ORIGINALS, 'SAM_0001_3.JPG': 'photo' }],
  ['Enter keeps both', (page) => page.keyboard.press('Enter'), { ...ORIGINALS, 'SAM_0001_3.JPG': 'photo' }],
  ['Replace writes over it', (page) => page.click('#askReplace button[value=replace]'), { ...ORIGINALS, 'SAM_0001.JPG': 'photo' }],
  ['Cancel saves nothing', (page) => page.click('#askReplace button[value=cancel]'), ORIGINALS],
  ['Escape saves nothing', (page) => page.keyboard.press('Escape'), ORIGINALS],
]) test(`saving into a folder that has the photo: ${how}`, async ({ page }) => {
  await load(page, FIXTURE);
  await saveIntoFolder(page, ORIGINALS);
  await expect(page.locator('#askReplace')).toBeVisible();
  expect(await folder(page)).toEqual(ORIGINALS);   // nothing is written before the answer
  await act(page);
  await expect(page.locator('#askReplace')).toBeHidden();
  await expect.poll(() => folder(page)).toEqual(want);
  await page.waitForTimeout(300);
  expect(await folder(page)).toEqual(want);
});

test('saving into a folder: Escape after an earlier Replace still saves nothing', async ({ page }) => {
  await load(page, FIXTURE);
  await saveIntoFolder(page, ORIGINALS);
  await page.click('#askReplace button[value=replace]');
  await expect.poll(() => folder(page)).toEqual({ ...ORIGINALS, 'SAM_0001.JPG': 'photo' });
  await saveIntoFolder(page, ORIGINALS);
  await expect(page.locator('#askReplace')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  expect(await folder(page)).toEqual(ORIGINALS);
});
