// Renders the Pardus mark to the app's icon files (SVG + PNGs) using headless Edge.
// Provenance: the panther silhouette is PhyloPic 9f33e613 by Margot Michaud (CC0), see app/brand/panther.js.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { markSVG } from '../app/brand/mark.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'app', 'icons'); fs.mkdirSync(DIR, { recursive: true });
fs.writeFileSync(path.join(DIR, 'pardus.svg'), markSVG({ size: 1024 }));
fs.writeFileSync(path.join(DIR, 'pardus-glyph.svg'), markSVG({ size: 1024, tile: false }));
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const page = await browser.newPage();
// Apple touch icons are square and unrounded (iOS applies its own mask): render without the tile corner.
for (const [name, px, corner] of [['apple-touch-icon.png', 180, 0], ['icon-192.png', 192, 0], ['icon-512.png', 512, 0], ['preview-512.png', 512, 0.225]]) {
  await page.setViewportSize({ width: px, height: px });
  await page.setContent(`<html><body style="margin:0;background:transparent">${markSVG({ size: px, corner })}</body></html>`);
  await page.screenshot({ path: path.join(DIR, name), omitBackground: true });
}
// Native app icon: 1024px, square, opaque (App Store/iOS icons must not have alpha).
const IOS = path.join(ROOT, 'ios', 'Pardus', 'Assets.xcassets', 'AppIcon.appiconset'); fs.mkdirSync(IOS, { recursive: true });
await page.setViewportSize({ width: 1024, height: 1024 });
await page.setContent(`<html><body style="margin:0;background:#F2A23A">${markSVG({ size: 1024, corner: 0 })}</body></html>`);
await page.screenshot({ path: path.join(IOS, 'icon-1024.png'), omitBackground: false });
await browser.close();
console.log('icons written to', DIR);
