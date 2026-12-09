#!/usr/bin/env node
// One-off purchase importer. Reads a CSV you have reviewed and creates
// purchases through the API.
//
//   node scripts/import-purchases.mjs reviewed-purchases.csv --dry-run
//   node scripts/import-purchases.mjs reviewed-purchases.csv
//
// Columns (case/space insensitive, any order):
//   date        YYYY-MM-DD
//   supplier    who/where you bought from
//   cost        total paid, number
//   quantity    units in the lot (optional)
//   pickup      pickup address (optional)
//   notes       free text (optional)
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const envFile = path.join(ROOT, '.env');
const KEY = process.env.EXPO_PUBLIC_INVENTORY_KEY ||
  (fs.existsSync(envFile)
    ? (fs.readFileSync(envFile, 'utf8').match(/^EXPO_PUBLIC_INVENTORY_KEY=(.*)$/m)?.[1] || '').trim()
    : '');
const BASE = process.env.INVENTORY_URL || 'http://127.0.0.1:4000';

const [, , fileArg, ...flags] = process.argv;
const dryRun = flags.includes('--dry-run');
if (!fileArg) {
  console.error('Usage: node scripts/import-purchases.mjs <file.csv> [--dry-run]');
  process.exit(1);
}

const parseCsv = (text) => {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((entry) => entry.some((value) => value.trim() !== ''));
};

const normalise = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, '_');

const run = async () => {
  const text = fs.readFileSync(path.resolve(fileArg), 'utf8');
  const [header, ...rows] = parseCsv(text);
  const columns = header.map(normalise);

  const index = (names) => {
    for (const name of names) {
      const found = columns.indexOf(name);
      if (found !== -1) return found;
    }
    return -1;
  };

  const at = {
    date: index(['date', 'purchase_date', 'purchased']),
    supplier: index(['supplier', 'seller', 'source', 'from']),
    cost: index(['cost', 'price', 'total', 'paid', 'amount']),
    quantity: index(['quantity', 'qty', 'units']),
    pickup: index(['pickup', 'pickup_address', 'address']),
    notes: index(['notes', 'note', 'memo']),
  };

  if (at.cost === -1) {
    console.error('No cost column found. Expected one of: cost, price, total, paid, amount');
    process.exit(1);
  }

  let created = 0;
  let skipped = 0;

  for (const row of rows) {
    const cost = Number(String(row[at.cost] || '').replace(/[$,\s]/g, ''));
    if (!Number.isFinite(cost) || cost <= 0) {
      skipped += 1;
      continue;
    }

    const rawDate = at.date === -1 ? '' : String(row[at.date] || '').trim();
    const parsed = rawDate ? new Date(rawDate) : null;
    const purchaseDate = parsed && !Number.isNaN(parsed.getTime()) ? parsed.getTime() : Date.now();
    const supplier = at.supplier === -1 ? '' : String(row[at.supplier] || '').trim();
    const quantityRaw = at.quantity === -1 ? '' : String(row[at.quantity] || '').trim();
    const quantity = quantityRaw ? Number(quantityRaw) || null : null;

    const body = {
      name: supplier ? `${supplier} purchase` : 'Imported purchase',
      supplier: supplier || null,
      cost,
      quantity,
      purchaseDate,
      pickupAddress: at.pickup === -1 ? null : String(row[at.pickup] || '').trim() || null,
      notes: at.notes === -1 ? null : String(row[at.notes] || '').trim() || null,
    };

    if (dryRun) {
      console.log('would create', JSON.stringify(body));
      created += 1;
      continue;
    }

    const res = await fetch(`${BASE}/api/inventory/purchases`, {
      method: 'POST',
      headers: { 'x-inventory-key': KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.error('failed:', res.status, (await res.text()).slice(0, 120), body.name);
      skipped += 1;
      continue;
    }
    created += 1;
  }

  console.log(`${dryRun ? 'dry run: ' : ''}rows=${rows.length} created=${created} skipped=${skipped}`);
};

run().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
