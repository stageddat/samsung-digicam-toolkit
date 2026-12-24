// End-to-end: drop real files and folders on the page, served and opened straight from disk (file://).
import { test, expect } from '@playwright/test';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, 'fixtures');   // two photos
const PHOTO = join(FIXTURES, 'SAM_0001.JPG');

for (const [how, url] of [['served', 'index.html'], ['from disk', pathToFileURL(join(here, '../../index.html')).href]]) {
  for (const [what, files, count] of [['a photo', [PHOTO], 1], ['a folder', [FIXTURES], 2]]) {
    test(`dropping ${what} loads it (page ${how})`, async ({ page }) => {
      const dialogs = [];
      page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
      await page.goto(url);
      const cdp = await page.context().newCDPSession(page);
      for (const type of ['dragEnter', 'dragOver', 'drop']) {
        await cdp.send('Input.dispatchDragEvent', { type, x: 140, y: 300, data: { items: [], files, dragOperationsMask: 1 } });
      }
      await expect.poll(() => page.evaluate(() => __es70.photos.length)).toBe(count);
      expect(dialogs).toEqual([]);
    });
  }
}
