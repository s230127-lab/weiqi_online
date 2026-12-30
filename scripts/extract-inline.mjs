#!/usr/bin/env node
/**
 * Extract the single inline <script> of a game page so CI can run `node --check`
 * on it. Fails when a page has zero or multiple inline scripts (that would mean
 * the page structure changed and this check would silently stop covering it).
 *
 * Usage: node scripts/extract-inline.mjs <page.html> <out.js>
 */
import { readFileSync, writeFileSync } from 'node:fs';

const [htmlPath, outPath] = process.argv.slice(2);
if (!htmlPath || !outPath) {
  console.error('usage: node scripts/extract-inline.mjs <page.html> <out.js>');
  process.exit(2);
}

const html = readFileSync(htmlPath, 'utf8');
const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)];
const inline = scripts.filter(([, attrs, body]) => !/\bsrc\s*=/i.test(attrs) && body.trim());

if (inline.length !== 1) {
  console.error(`${htmlPath}: expected exactly one inline script, found ${inline.length}`);
  process.exit(1);
}

writeFileSync(outPath, inline[0][2], 'utf8');
console.log(`Extracted inline JavaScript from ${htmlPath} -> ${outPath}`);
