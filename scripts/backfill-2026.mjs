#!/usr/bin/env node
// Backfill 2026 eBay sales with real item names/IDs from the Fulfillment API.
// Fees and label costs come from Finances (cached per order). Orders that
// already have a sale are skipped, so it is safe to re-run.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const envFile = path.join(ROOT, '.env');
const KEY = process.env.EXPO_PUBLIC_INVENTORY_KEY ||
  (fs.existsSync(envFile)
    ? (fs.readFileSync(envFile, 'utf8').match(/^EXPO_PUBLIC_INVENTORY_KEY=(.*)$/m)?.[1] || '').trim()
    : '');
const BASE = process.env.INVENTORY_URL || 'http://127.0.0.1:4000';
const YEAR = Number(process.env.BACKFILL_YEAR || 2026);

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
const money = (value) => Math.abs(Number(value?.value ?? value ?? 0)) || 0;
const round2 = (value) => Math.round(value * 100) / 100;

const run = async () => {
  const start = Date.UTC(YEAR, 0, 1);
  const end = Date.now();

  const [existingSales, existingItems, boxes] = await Promise.all([
    api('/api/inventory/sales'),
    api('/api/inventory/items?includeSold=true'),
    api('/api/inventory/boxes'),
  ]);

  const knownOrders = new Set((existingSales || []).map((s) => s.ebayOrderId).filter(Boolean));
  const itemByEbayId = new Map();
  for (const item of existingItems || []) {
    if (item.ebayItemId) itemByEbayId.set(String(item.ebayItemId), item);
  }

  let box = (boxes || []).find((b) => (b.name || '').toLowerCase() === 'unsorted');
  if (!box) {
    box = await api('/api/inventory/boxes', {
      method: 'POST',
      body: JSON.stringify({ name: 'Unsorted', description: 'Items imported from eBay' }),
    });
  }

  const finances = new Map();
  const financeFor = async (orderId) => {
    if (finances.has(orderId)) return finances.get(orderId);
    let value = null;
    try {
      const data = await api(`/api/ebay/finances/transaction?orderId=${encodeURIComponent(orderId)}`);
      let gross = 0;
      let fee = 0;
      let label = 0;
      for (const tx of data?.transactions || []) {
        if (tx.transactionType === 'SALE') {
          gross += money(tx.totalFeeBasisAmount);
          fee += money(tx.totalFeeAmount);
        } else if (tx.transactionType === 'SHIPPING_LABEL') {
          label += money(tx.amount);
        }
      }
      if (gross > 0) value = { gross, fee, label };
    } catch {
      value = null;
    }
    finances.set(orderId, value);
    return value;
  };

  let cursor = start;
  let orders = 0;
  let createdSales = 0;
  let createdItems = 0;
  let skipped = 0;

  while (cursor < end) {
    const from = new Date(cursor).toISOString();
    const to = new Date(Math.min(cursor + 89 * DAY, end)).toISOString();
    cursor += 89 * DAY;

    let offset = 0;
    let total = null;
    while (total === null || offset < total) {
      let page;
      try {
        page = await api(
          `/api/ebay/fulfillment/orders?from=${encodeURIComponent(from)}` +
            `&to=${encodeURIComponent(to)}&limit=200&offset=${offset}`
        );
      } catch (error) {
        console.log(`stop at ${from.slice(0, 10)}: ${error.message}`);
        total = 0;
        break;
      }
      total = Number(page?.total ?? 0);
      const list = page?.orders || [];
      if (list.length === 0) break;

      for (const order of list) {
        orders += 1;
        const orderId = order.orderId || order.legacyOrderId;
        if (!orderId || knownOrders.has(orderId)) { skipped += 1; continue; }

        const lineItems = order.lineItems || [];
        if (lineItems.length === 0) { skipped += 1; continue; }

        const money_ = await financeFor(orderId);
        const gross = money_?.gross || money(order.pricingSummary?.total);
        const fee = money_?.fee || money(order.totalMarketplaceFee);
        const label = money_?.label || 0;
        const soldDate = order.creationDate ? new Date(order.creationDate).getTime() : Date.now();

        const weights = lineItems.map((li) => money(li.lineItemCost) * (Number(li.quantity) || 1));
        const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;

        for (let index = 0; index < lineItems.length; index += 1) {
          const li = lineItems[index];
          const ebayItemId = li.legacyItemId ? String(li.legacyItemId) : null;
          const share = weights[index] / totalWeight || 1 / lineItems.length;

          let item = ebayItemId ? itemByEbayId.get(ebayItemId) : null;
          if (!item) {
            item = await api('/api/inventory/items', {
              method: 'POST',
              body: JSON.stringify({
                boxId: box.id,
                name: li.title || `eBay item ${ebayItemId || ''}`,
                description: 'Imported from an eBay sale',
                quantity: Number(li.quantity) || 1,
                category: 'eBay',
                ebayItemId,
                listingStatus: 'ended',
              }),
            });
            if (ebayItemId) itemByEbayId.set(ebayItemId, item);
            createdItems += 1;
          }

          await api('/api/inventory/sales', {
            method: 'POST',
            body: JSON.stringify({
              itemId: item.id,
              quantity: Math.max(1, Number(li.quantity) || 1),
              channel: 'ebay',
              salePrice: round2(gross * share),
              shippingCharged: 0,
              fees: round2(fee * share),
              shippingCost: index === 0 ? round2(label) : 0,
              buyer: order.buyer?.username || null,
              notes: `eBay order ${orderId}`,
              soldDate,
              ebayOrderId: orderId,
              ebayTransactionId: li.lineItemId || null,
            }),
          });
          createdSales += 1;
        }

        knownOrders.add(orderId);
      }

      offset += 200;
    }
  }

  console.log(`orders=${orders} createdItems=${createdItems} createdSales=${createdSales} skipped=${skipped}`);
};

run().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
