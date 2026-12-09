#!/usr/bin/env node
// Uploads the mined candidates to the server so the review page can use them.
//   node scripts/push-facebook-candidates.mjs [file.json]
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const envFile = path.join(ROOT, '.env');
const KEY = process.env.EXPO_PUBLIC_INVENTORY_KEY ||
  (fs.existsSync(envFile)
    ? (fs.readFileSync(envFile, 'utf8').match(/^EXPO_PUBLIC_INVENTORY_KEY=(.*)$/m)?.[1] || '').trim()
    : '');
const BASE = process.env.INVENTORY_URL || 'http://127.0.0.1:4000';

const file =
  process.argv[2] || '/home/sammyb/data/facebook/purchase-candidates.csv.json';

const run = async () => {
  const candidates = JSON.parse(fs.readFileSync(file, 'utf8'));
  const res = await fetch(`${BASE}/api/inventory/facebook/candidates`, {
    method: 'POST',
    headers: { 'x-inventory-key': KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ candidates }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('failed:', res.status, JSON.stringify(data).slice(0, 200));
    process.exit(1);
  }
  console.log(`uploaded ${data.count} candidate(s)`);
};

run().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
