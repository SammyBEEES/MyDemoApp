#!/usr/bin/env node
// Pull eBay into the inventory database: active listings become items, sold
// orders become deduped sale records. Runs on the Pi against localhost, so it
// does not depend on the phone/web app being open.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const envFile = path.join(ROOT, '.env');
const KEY = process.env.EXPO_PUBLIC_INVENTORY_KEY ||
  (fs.existsSync(envFile)
    ? (fs.readFileSync(envFile, 'utf8').match(/^EXPO_PUBLIC_INVENTORY_KEY=(.*)$/m)?.[1] || '').trim()
    : '');
const BASE = process.env.INVENTORY_URL || 'http://127.0.0.1:4000';

if (!KEY) {
  console.error('Missing inventory key (.env EXPO_PUBLIC_INVENTORY_KEY)');
  process.exit(1);
}

const api = async (pathname, options = {}) => {
  const res = await fetch(`${BASE}${pathname}`, {
    ...options,
    headers: { 'x-inventory-key': KEY, 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) throw new Error(`${pathname} -> ${res.status} ${text.slice(0, 200)}`);
  return data;
};

const key = (value) => (value ? String(value) : '');

const run = async () => {
  const [listingData, orderData, items, boxes, existingSales] = await Promise.all([
    api('/api/ebay/listings'),
    api('/api/ebay/orders'),
    api('/api/inventory/items?includeSold=true'),
    api('/api/inventory/boxes'),
    api('/api/inventory/sales'),
  ]);

  const saleKey = (orderId, transactionId) => `${orderId || ''}|${transactionId || ''}`;
  const saleByKey = new Map();
  for (const sale of existingSales || []) {
    saleByKey.set(saleKey(sale.ebayOrderId, sale.ebayTransactionId), sale);
  }

  const listings = listingData?.listings || [];
  const orders = orderData?.orders || [];

  let box = (boxes || []).find((b) => (b.name || '').toLowerCase() === 'unsorted');
  if (!box) {
    box = await api('/api/inventory/boxes', {
      method: 'POST',
      body: JSON.stringify({ name: 'Unsorted', description: 'Items imported from eBay' }),
    });
  }

  const byEbayId = new Map();
  for (const item of items || []) {
    if (key(item.ebayItemId)) byEbayId.set(key(item.ebayItemId), item);
  }

  let created = 0;
  let updated = 0;
  for (const listing of listings) {
    const id = key(listing.itemId);
    if (!id) continue;
    const match = byEbayId.get(id);
    if (match) {
      if (match.listingStatus !== 'listed') {
        await api(`/api/inventory/items/${encodeURIComponent(match.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ listingStatus: 'listed' }),
        });
        updated += 1;
      }
      continue;
    }
    const item = await api('/api/inventory/items', {
      method: 'POST',
      body: JSON.stringify({
        boxId: box.id,
        name: listing.title || `eBay item ${id}`,
        description: listing.sku ? `eBay SKU: ${listing.sku}` : '',
        quantity: Number(listing.quantity) || 1,
        category: 'eBay',
        imageUri: listing.picture || null,
        ebayItemId: id,
        listingStatus: 'listed',
        listedPrice: Number(listing.price) || 0,
        listedAt: Date.now(),
      }),
    });
    byEbayId.set(id, item);
    created += 1;
  }

  // Real fees, label costs and gross amounts come from the Sell Finances API.
  const financeCache = new Map();
  const financesForOrder = async (orderId) => {
    if (!orderId) return null;
    if (financeCache.has(orderId)) return financeCache.get(orderId);
    let value = null;
    try {
      const data = await api(`/api/ebay/finances/transaction?orderId=${encodeURIComponent(orderId)}`);
      const transactions = data?.transactions || [];
      let gross = 0;
      let fee = 0;
      let label = 0;
      for (const tx of transactions) {
        const amount = Math.abs(Number(tx.amount?.value || 0));
        if (tx.transactionType === 'SALE') {
          gross += Math.abs(Number(tx.totalFeeBasisAmount?.value || 0));
          fee += Math.abs(Number(tx.totalFeeAmount?.value || 0));
        } else if (tx.transactionType === 'SHIPPING_LABEL') {
          label += amount;
        }
      }
      if (gross > 0 || fee > 0) value = { gross, fee, label };
    } catch {
      value = null;
    }
    financeCache.set(orderId, value);
    return value;
  };

  let sales = 0;
  let duplicates = 0;
  for (const order of orders) {
    const id = key(order.itemId);
    if (!id) continue;
    let item = byEbayId.get(id);
    if (!item) {
      item = await api('/api/inventory/items', {
        method: 'POST',
        body: JSON.stringify({
          boxId: box.id,
          name: order.title || `eBay item ${id}`,
          description: 'Imported from an eBay sale',
          quantity: Number(order.quantity) || 1,
          category: 'eBay',
          imageUri: order.picture || null,
          ebayItemId: id,
          listingStatus: 'ended',
        }),
      });
      byEbayId.set(id, item);
    }

    const known = saleByKey.get(saleKey(order.orderId, order.transactionId));
    const needsFinances = !known || known.feesEstimated || !(Number(known.fees) > 0);
    const money = needsFinances ? await financesForOrder(order.orderId) : null;
    const body = {
      itemId: item.id,
      quantity: Math.max(1, Number(order.quantity) || 1),
      channel: 'ebay',
      salePrice: money ? money.gross : Number(order.price) || 0,
      buyer: order.buyer || null,
      notes: order.orderId ? `eBay order ${order.orderId}` : null,
      soldDate: order.createdDate ? new Date(order.createdDate).getTime() : Date.now(),
      ebayOrderId: order.orderId || null,
      ebayTransactionId: order.transactionId || null,
    };
    if (money) {
      body.shippingCharged = 0;
      body.fees = money.fee;
      body.shippingCost = money.label;
    } else if (!known) {
      body.shippingCharged = Number(order.shippingCharged) || 0;
    }
    const result = await api('/api/inventory/sales', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    if (result?.skipped) duplicates += 1;
    else sales += 1;
  }

  console.log(
    `listings=${listings.length} created=${created} updated=${updated} ` +
      `orders=${orders.length} sales=${sales} duplicates=${duplicates}`
  );
};

run().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
