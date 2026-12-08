#!/usr/bin/env node
// Backfill eBay sales history from the Sell Finances API (up to five years).
// Groups SALE / SHIPPING_LABEL transactions by order and records one sale per
// order. Orders that already have a sale are skipped, so this is safe to re-run.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const envFile = path.join(ROOT, '.env');
const KEY = process.env.EXPO_PUBLIC_INVENTORY_KEY ||
  (fs.existsSync(envFile)
    ? (fs.readFileSync(envFile, 'utf8').match(/^EXPO_PUBLIC_INVENTORY_KEY=(.*)$/m)?.[1] || '').trim()
    : '');
const BASE = process.env.INVENTORY_URL || 'http://127.0.0.1:4000';

const api = async (pathname, options = {}) => {
  const res = await fetch(`${BASE}${pathname}`, {
    ...options,
    headers: { 'x-inventory-key': KEY, 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) throw new Error(`${pathname} -> ${res.status} ${text.slice(0, 200)}`);
  return data;
};

const DAY = 24 * 60 * 60 * 1000;
const WINDOW = 89 * DAY;
const YEARS = Number(process.env.BACKFILL_YEARS || 5);
const end = Date.now();
const start = end - YEARS * 365 * DAY;

const money = (value) => Math.abs(Number(value?.value ?? 0)) || 0;

const run = async () => {
  const existing = (await api('/api/inventory/sales')) || [];
  const knownOrders = new Set(existing.map((sale) => sale.ebayOrderId).filter(Boolean));

  let cursor = start;
  let created = 0;
  let skipped = 0;
  let windows = 0;

  while (cursor < end) {
    const from = new Date(cursor).toISOString();
    const to = new Date(Math.min(cursor + WINDOW, end)).toISOString();
    cursor += WINDOW;
    windows += 1;

    let offset = 0;
    let total = null;
    while (total === null || offset < total) {
      let page;
      try {
        page = await api(
          `/api/ebay/finances/transaction?from=${encodeURIComponent(from)}` +
            `&to=${encodeURIComponent(to)}&limit=100&offset=${offset}`
        );
      } catch (error) {
        console.log(`stop at ${from.slice(0, 10)}: ${error.message}`);
        total = 0;
        break;
      }
      total = Number(page?.total ?? 0);
      const transactions = page?.transactions || [];
      if (transactions.length === 0) break;

      const byOrder = new Map();
      for (const tx of transactions) {
        const orderId = tx.orderId;
        if (!orderId) continue;
        const entry = byOrder.get(orderId) || { gross: 0, fee: 0, label: 0, date: null, txId: null };
        if (tx.transactionType === 'SALE') {
          entry.gross += money(tx.totalFeeBasisAmount);
          entry.fee += money(tx.totalFeeAmount);
          entry.txId = entry.txId || tx.transactionId;
        } else if (tx.transactionType === 'SHIPPING_LABEL') {
          entry.label += money(tx.amount);
        }
        const when = tx.transactionDate ? new Date(tx.transactionDate).getTime() : null;
        if (when && (!entry.date || when < entry.date)) entry.date = when;
        byOrder.set(orderId, entry);
      }

      for (const [orderId, entry] of byOrder) {
        if (knownOrders.has(orderId)) { skipped += 1; continue; }
        if (entry.gross <= 0) { skipped += 1; continue; }
        await api('/api/inventory/sales', {
          method: 'POST',
          body: JSON.stringify({
            itemName: `eBay order ${orderId}`,
            channel: 'ebay',
            salePrice: entry.gross,
            shippingCharged: 0,
            fees: entry.fee,
            shippingCost: entry.label,
            soldDate: entry.date || new Date(from).getTime(),
            ebayOrderId: orderId,
            ebayTransactionId: entry.txId || `${orderId}-backfill`,
            notes: 'Backfilled from eBay Finances',
          }),
        });
        knownOrders.add(orderId);
        created += 1;
      }

      offset += 100;
    }
  }

  console.log(`windows=${windows} created=${created} skipped=${skipped}`);
};

run().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
