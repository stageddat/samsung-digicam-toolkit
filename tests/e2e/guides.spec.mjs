// The guides are plain pages: every address in the sitemap exists, matches its canonical, and has no broken links.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const SITE = 'https://digicam.stageddat.dev/';
const paths = [...readFileSync(new URL('../../sitemap.xml', import.meta.url), 'utf8').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1].replace(SITE, ''));

for (const path of paths) test(`/${path} is complete`, async ({ page, request, baseURL }) => {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(path || './');
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', SITE + path);
  const urls = await page.evaluate(() => [...document.querySelectorAll('a[href], img[src], link[href]')].map((e) => e.href || e.src));
  const share = await page.locator('meta[property="og:image"]').getAttribute('content');
  for (const url of new Set([...urls, share.replace(SITE, baseURL)])) {
    if (url.startsWith(baseURL)) expect((await request.get(url)).status(), url).toBe(200);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
});
