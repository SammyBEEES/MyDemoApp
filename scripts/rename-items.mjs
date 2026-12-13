#!/usr/bin/env node
// One-off: rewrite existing item names with the simplified scheme, keeping the
// old name in originalName. Mirrors services/nameCleanup.js.
//
//   node scripts/rename-items.mjs --dry-run
//   node scripts/rename-items.mjs
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const envFile = path.join(ROOT, '.env');
const KEY = process.env.EXPO_PUBLIC_INVENTORY_KEY ||
  (fs.existsSync(envFile)
    ? (fs.readFileSync(envFile, 'utf8').match(/^EXPO_PUBLIC_INVENTORY_KEY=(.*)$/m)?.[1] || '').trim()
    : '');
const BASE = process.env.INVENTORY_URL || 'http://127.0.0.1:4000';
const dryRun = process.argv.includes('--dry-run');

const NOISE = [
  /\b(brand new|new sealed|new in box|new in sealed box|nisb|mib|nrfb|nib)\b/gi,
  /\b(case fresh|sealed|never opened|unopened)\b/gi,
  /\b(free (and )?(fast )?shipping|fast shipping|ships fast|free postage)\b/gi,
  /\b(please (read|look)|read (the )?description|l@@k|look at pictures)\b/gi,
  /\b(obo|o\.b\.o\.?|or best offer|best offer)\b/gi,
  /\b(rare|htf|hard to find|vhtf|must see|must have)\b/gi,
  /\b(used|pre-?owned|preowned|excellent condition|great condition|mint)\b/gi,
  /\b(retired|retiring soon|discontinued|sold out|clearance)\b/gi,
  /\b(new)\b/gi,
];
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{20E3}\u{1F1E6}-\u{1F1FF}]/gu;
const tidy = (value) => {
  let text = String(value || '').replace(EMOJI, ' ');
  text = text.replace(/\s*[|]\s*/g, ' - ');
  text = text.replace(/\s+[-\u2013\u2014]\s+/g, ' - ');   // spaced dashes only
  text = text.replace(/[-\u2013\u2014]{2,}/g, ' - ');        // runs of dashes
  text = text.replace(/[*#~`]+/g, ' ');                    // stray symbols
  text = text.replace(/\//g, ' ');
  text = text.replace(/!+/g, '');
  text = text.replace(/,\s*U\.?S\.?A?\.?\s*(?=,|$)/gi, ' ');
  text = text.replace(/\s*,\s*/g, ', ');
  text = text.replace(/(,\s*)+/g, ', ');
  text = text.replace(/\s{2,}/g, ' ');
  return text
    .replace(/^[\s,;:.\-\u2013\u2014]+/, '')
    .replace(/[\s,;:.\-\u2013\u2014]+$/, '')
    .trim();
};

const stripNoise = (value) => {
  let text = ` ${value} `;
  for (const pattern of NOISE) text = text.replace(pattern, ' ');
  return tidy(text.replace(/\s{2,}/g, ' '));
};

const SET_NUMBER = /\b(\d{4,6})\b/;

const simplifyLego = (name, setNumber) => {
  const number = setNumber || (SET_NUMBER.exec(name) || [])[1];
  if (!number) return null;
  let rest = name
    .replace(/\blego\b/gi, ' ')
    .replace(new RegExp(`\\b${number}\\b`, 'g'), ' ')
    .replace(/\b(star wars|technic|city|friends|ninjago|ideas|creator|architecture)\b/gi, ' ')
    .replace(/\b(set|building set|bricks?)\b/gi, ' ');
  rest = stripNoise(rest);
  const theme = /\b(star wars|technic|city|friends|ninjago|ideas|creator|architecture)\b/i.exec(name);
  const parts = ['LEGO', number];
  if (theme) parts.push(theme[1].replace(/\b\w/g, (c) => c.toUpperCase()));
  if (rest) parts.push(rest);
  return parts.join(' ').replace(/\s{2,}/g, ' ').trim();
};

const simplifyItemName = (rawName, specifics) => {
  const name = String(rawName || '').replace(/\s+/g, ' ').trim();
  if (!name) return '';
  if (/lego/i.test(name)) {
    const lego = simplifyLego(name, specifics?.['Set Number']);
    if (lego) return lego;
  }
  return stripNoise(name);
};

const api = async (pathname, options = {}) => {
  const res = await fetch(`${BASE}${pathname}`, {
    ...options,
    headers: { 'x-inventory-key': KEY, 'Content-Type': 'application/json' },
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) throw new Error(`${pathname} -> ${res.status} ${text.slice(0, 120)}`);
  return data;
};

const run = async () => {
  const items = (await api('/api/inventory/items?includeSold=true')) || [];
  let changed = 0;
  let skipped = 0;

  for (const item of items) {
    let specifics = item.specifics;
    if (typeof specifics === 'string') {
      try { specifics = JSON.parse(specifics); } catch { specifics = {}; }
    }
    const source = item.originalName || item.name;
    const next = simplifyItemName(source, specifics || {});
    if (!next || next === item.name) {
      skipped += 1;
      continue;
    }
    if (dryRun) {
      console.log(`would rename: ${source}\n          -> ${next}`);
      changed += 1;
      continue;
    }
    await api(`/api/inventory/items/${encodeURIComponent(item.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: next,
        originalName: item.originalName || item.name,
      }),
    });
    changed += 1;
    console.log(`renamed: ${next}`);
  }

  console.log(`${dryRun ? 'dry run: ' : ''}items=${items.length} changed=${changed} unchanged=${skipped}`);
};

run().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
