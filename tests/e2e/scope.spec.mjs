// End-to-end: "Apply changes to" (this photo, the selected ones or all), with every photo keeping its own
// settings until the download.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, 'fixtures/SAM_0001.JPG'));
globalThis.window = globalThis.window || {};
vm.runInThisContext(readFileSync(join(here, '../../js/exif.js'), 'utf8'));
const Exif = window.Exif;

test.beforeEach(async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.errors = errors;
  await page.goto('index.html');
});
test.afterEach(async ({ page }) => { expect(page.errors).toEqual([]); });

const file = (i) => ({ name: `SAM_000${i}.JPG`, mimeType: 'image/jpeg', buffer: Buffer.concat([src, Buffer.alloc(i)]) });
async function load(page, n = 3) {
  await page.setInputFiles('#pickFiles', Array.from({ length: n }, (_, i) => file(i + 1)));
  await page.waitForFunction((n) => __es70.photos.length === n && __es70.photos.every((p) => p.hasStamp !== null), n);
}
const scope = (page, v) => page.click(`.scope-btn[data-scope=${v}]`);
const select = (page, i) => page.locator('.tile .sel').nth(i).click();
const show = (page, i) => page.locator('.tile .cap').nth(i).click();
const edits = (page, group, key) => page.evaluate(([g, k]) => __es70.photos.map((p) => p.edit[g][k]), [group, key]);

test('one by one, some and all: "Download all" gives each photo its own result', async ({ page }) => {
  test.slow();
  await load(page);
  // all: a stamp
  await page.selectOption('#stAction', 'add');
  // selected: rotate two
  await select(page, 1); await select(page, 2);
  await scope(page, 'selected');
  await page.click('#rotR');
  // one by one: a date for the first, no stamp on the last
  await scope(page, 'this');
  await page.check('input[name=dateMode][value=set]');
  await page.fill('#setDate', '2025-06-14T21:08:00');
  await show(page, 2);
  await expect(page.locator('.scope-btn[data-scope=this]')).toHaveAttribute('aria-pressed', 'true');
  await page.selectOption('#stAction', 'keep');

  expect(await edits(page, 'stamp', 'action')).toEqual(['add', 'add', 'keep']);
  expect(await edits(page, 'frame', 'rotate')).toEqual([0, 90, 90]);

  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#saveAll')]);
  const zip = Array.from(readFileSync(await dl.path()));
  const files = await page.evaluate(async (zip) => {
    const z = await JSZip.loadAsync(new Uint8Array(zip));
    const out = [];
    for (const name of Object.keys(z.files).sort()) {
      const bytes = await z.files[name].async('uint8array');
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
      // an upright copy, to look for the stamp where the camera puts it
      const turned = bmp.height > bmp.width;
      const c = document.createElement('canvas'); c.width = 4000; c.height = 3000;
      const x = c.getContext('2d');
      if (turned) { x.translate(0, 3000); x.rotate(-Math.PI / 2); }
      x.drawImage(bmp, 0, 0);
      out.push({ name, turned, stamp: Stamp.detect(x.getImageData(0, 0, 4000, 3000)), date: Exif.read(bytes).date });
    }
    return out;
  }, zip);
  const old = Exif.read(new Uint8Array(src)).date;
  expect(files).toEqual([
    { name: 'SAM_0001.JPG', turned: false, stamp: true, date: Exif.parseExifDate('2025:06:14 21:08:00') },
    { name: 'SAM_0002.JPG', turned: true, stamp: true, date: old },
    { name: 'SAM_0003.JPG', turned: true, stamp: false, date: old },
  ]);
});

test('a change touches only that setting, and different values show as Mixed', async ({ page }) => {
  await load(page);
  await scope(page, 'this');
  await page.selectOption('#stAction', 'add');
  await page.selectOption('#stFormat', 'YMD');
  await page.locator('[data-adj=contrast]').fill('20');
  await scope(page, 'all');
  await expect(page.locator('#stAction')).toHaveValue('mixed');
  await expect(page.locator('output[data-for=contrast]')).toHaveText('Mixed');
  await page.selectOption('#outCrop', '1:1');
  expect(await edits(page, 'stamp', 'action')).toEqual(['add', 'keep', 'keep']);
  expect(await edits(page, 'adjust', 'contrast')).toEqual([20, 0, 0]);
  expect(await edits(page, 'frame', 'crop')).toEqual(['1:1', '1:1', '1:1']);
  // the last change wins
  await page.selectOption('#stAction', 'remove');
  await expect(page.locator('#stAction')).toHaveValue('remove');
  expect(await edits(page, 'stamp', 'action')).toEqual(['remove', 'remove', 'remove']);
});

test('the real date of one photo moves the others by the same amount', async ({ page }) => {
  await load(page);
  await page.check('input[name=dateMode][value=set]');
  await page.fill('#setDate', '2010-01-03T01:14:00');
  await expect(page.locator('#dateHint')).toContainText('The other 2 photos move by the same amount (+2 d 1 h 0 min)');
  // the same offset shows as a shift, and typing in a field keeps what is typed
  await page.check('input[name=dateMode][value=shift]');
  await expect(page.locator('#shDays')).toHaveValue('2');
  await page.fill('#shHours', '30');
  await expect(page.locator('#shHours')).toHaveValue('30');
  expect(await edits(page, 'date', 'hours')).toEqual([30, 30, 30]);
  await page.check('input[name=dateMode][value=keep]');
  await expect(page.locator('#meta .new')).toHaveCount(0);
});

test('undo goes back one change at a time; Reset clears only the photos in scope', async ({ page }) => {
  await load(page);
  await page.selectOption('#stAction', 'add');
  await scope(page, 'this');
  await page.click('#rotR');
  await page.click('#rotR');
  // dragging the stamp is one step, and moves it on this photo only
  await page.waitForTimeout(300);
  await page.waitForFunction(() => document.querySelector('#busy').hidden);
  const box = await page.locator('#preview').boundingBox();
  const at = await page.evaluate(() => {
    const p = __es70.photos[0], b = Stamp.bounds(4000, 3000, p.date, p.edit.stamp);
    return [1 - (b.x + b.w / 2) / 4000, 1 - (b.y + b.h / 2) / 3000];   // the photo is upside down
  });
  await page.mouse.move(box.x + at[0] * box.width, box.y + at[1] * box.height);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  expect(await edits(page, 'stamp', 'position')).toEqual(['custom', 'camera', 'camera']);

  await page.keyboard.press('Control+z');
  expect(await edits(page, 'stamp', 'position')).toEqual(['camera', 'camera', 'camera']);
  await page.click('#undo');
  expect(await edits(page, 'frame', 'rotate')).toEqual([90, 0, 0]);

  await page.click('#resetScope');
  expect(await edits(page, 'stamp', 'action')).toEqual(['keep', 'add', 'add']);
  await page.click('#undo');
  expect(await edits(page, 'stamp', 'action')).toEqual(['add', 'add', 'add']);
  expect(await edits(page, 'frame', 'rotate')).toEqual([90, 0, 0]);
  await page.click('#undo'); await page.click('#undo');
  expect(await edits(page, 'stamp', 'action')).toEqual(['keep', 'keep', 'keep']);
  await expect(page.locator('#undo')).toBeDisabled();
});

test('"Selected" without a selection changes nothing, and warns', async ({ page }) => {
  await load(page);
  await scope(page, 'selected');
  await expect(page.locator('#scopeHint')).toContainText('No photos selected');
  await expect(page.locator('#stAction')).toBeDisabled();
  await page.locator('body').press('r');
  expect(await edits(page, 'frame', 'rotate')).toEqual([0, 0, 0]);
  await select(page, 1);
  await expect(page.locator('#scopeHint')).toContainText('The photo on screen is not selected');
  await page.locator('body').press('r');
  expect(await edits(page, 'frame', 'rotate')).toEqual([0, 90, 0]);
});

test('photos added later follow the changes made to all, not those made to one', async ({ page }) => {
  await load(page, 2);
  await page.selectOption('#stAction', 'add');
  await page.click('#rotR');
  await scope(page, 'this');
  await page.selectOption('#stFormat', 'YMD');
  await page.setInputFiles('#pickFiles', [file(3)]);
  await page.waitForFunction(() => __es70.photos.length === 3);
  expect(await edits(page, 'stamp', 'action')).toEqual(['add', 'add', 'add']);
  expect(await edits(page, 'stamp', 'format')).toEqual(['YMD', 'DMY', 'DMY']);
  expect(await edits(page, 'frame', 'rotate')).toEqual([90, 90, 0]);
});

test('settings saved by the previous version are still read', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('es70-toolkit-settings', JSON.stringify({
    stamp: { action: 'add', format: 'YMD', dragOne: true }, out: { size: '1024', crop: '3:2', quality: 80, name: 'suffix' }, redeye: { pupil: 120 } })));
  await page.reload();
  await load(page, 1);
  await expect(page.locator('#stFormat')).toHaveValue('YMD');
  await expect(page.locator('#outCrop')).toHaveValue('3:2');
  await expect(page.locator('#outSize')).toHaveValue('1024');
  await expect(page.locator('#reSize')).toHaveValue('120');
  expect(await page.evaluate(() => 'dragOne' in __es70.photos[0].edit.stamp)).toBe(false);
});

test('Delete takes the photo on screen off the list, or the selected ones; undo brings them back', async ({ page }) => {
  await load(page, 4);
  const names = () => page.evaluate(() => __es70.photos.map((p) => p.name[7]).join(''));
  const shown = page.locator('.tile.current .n');
  await show(page, 1);
  await page.click('#rotR');
  // still on "All": only the photo on screen goes, and the next one is shown
  await page.keyboard.press('Delete');
  expect(await names()).toBe('134');
  await expect(shown).toHaveText('SAM_0003');
  await page.keyboard.press('Control+z');
  expect(await names()).toBe('1234');
  await expect(shown).toHaveText('SAM_0002');
  expect(await edits(page, 'frame', 'rotate')).toEqual([90, 90, 90, 90]);

  // in a text field the key edits the text
  await page.check('input[name=dateMode][value=shift]');
  await page.locator('#shDays').press('Delete');
  expect(await names()).toBe('1234');

  await select(page, 2); await select(page, 3);
  await scope(page, 'selected');
  await page.click('#remove');
  expect(await names()).toBe('12');
  await expect(shown).toHaveText('SAM_0002');
  await expect(page.locator('#remove')).toBeDisabled();

  await scope(page, 'this');
  await page.keyboard.press('Delete');
  await expect(shown).toHaveText('SAM_0001');   // it was the last one: back to the previous
  await page.keyboard.press('Delete');
  expect(await names()).toBe('');
  await expect(page.locator('#stageEmpty')).toBeVisible();
  await expect(page.locator('#dropHint')).toBeVisible();
  for (let i = 0; i < 3; i++) await page.click('#undo');
  expect(await names()).toBe('1234');
});

test('reloading or closing asks first only while there are photos', async ({ page }) => {
  const asked = [];
  page.on('dialog', (d) => { asked.push(d.type()); d.dismiss(); });
  await page.click('.scope-btn[data-scope=all]');   // browsers only ask once the page has been used
  await page.reload();
  expect(asked).toEqual([]);

  await load(page, 1);
  await page.click('#rotR');
  await page.evaluate(() => { setTimeout(() => location.reload()); });
  await expect.poll(() => asked).toEqual(['beforeunload']);
  expect(await edits(page, 'frame', 'rotate')).toEqual([90]);   // said no: everything is still there
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => asked.length).toBe(2);
  expect(page.isClosed()).toBe(false);

  await page.click('#clearAll');
  await page.reload();
  expect(asked.length).toBe(2);
});
