// Makes the home-screen icons from the supplied character art (run once; the PNGs are committed).
// Run: node mobile/tools/make-icons.mjs   (needs Playwright + Chromium)
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const svg = readFileSync(join(root, 'assets/01 - Characters/Red.svg'), 'utf8');
const out = join(here, '../icons');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const [name, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512]]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;width:${size}px;height:${size}px;background:radial-gradient(circle at 50% 42%,#4a3627,#1a110b 75%);display:flex;align-items:center;justify-content:center">
    <div style="width:74%;filter:drop-shadow(0 ${size * 0.025}px ${size * 0.03}px rgba(0,0,0,.55))">${svg.replace(/<\?xml[^>]*>/, '').replace('<svg ', '<svg style="width:100%;height:auto;display:block" ')}</div></body></html>`);
  await page.screenshot({ path: join(out, name) });
}
await browser.close();
console.log('icons written to mobile/icons/');
