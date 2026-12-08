import { getEbayListings, getEbayOrders } from './ebay';
import {
  addBox,
  addItem,
  getAllBoxes,
  getAllItemsIncludingSold,
  recordSale,
  updateItem,
} from './inventoryRepo';

const UNSORTED_BOX = 'Unsorted';

const findOrCreateUnsortedBox = async () => {
  const boxes = (await getAllBoxes()) || [];
  const match = boxes.find(
    (box) => (box.name || '').trim().toLowerCase() === UNSORTED_BOX.toLowerCase()
  );
  if (match) return match;
  const id = await addBox({ name: UNSORTED_BOX, description: 'Items imported from eBay' });
  return { id, name: UNSORTED_BOX };
};

const itemKey = (value) => (value ? String(value) : '');

// Pulls eBay into the local inventory:
//  - active listings become items marked as listed (once)
//  - sold order lines become items (if unknown) and a deduped sale record
export const syncEbayInventory = async ({ onProgress } = {}) => {
  const notify = (message) => onProgress?.(message);

  notify('Fetching eBay listings...');
  const [listingResult, orderResult] = await Promise.all([
    getEbayListings('active'),
    getEbayOrders(),
  ]);

  const listings = listingResult?.listings || [];
  const orders = orderResult?.orders || [];

  const box = await findOrCreateUnsortedBox();
  const existing = (await getAllItemsIncludingSold()) || [];
  const byEbayId = new Map();
  for (const item of existing) {
    const key = itemKey(item.ebayItemId);
    if (key) byEbayId.set(key, item);
  }

  let listed = 0;
  let linked = 0;

  for (const listing of listings) {
    const key = itemKey(listing.itemId);
    if (!key) continue;
    const match = byEbayId.get(key);
    if (match) {
      if (match.listingStatus !== 'listed') {
        await updateItem(match.id, { listingStatus: 'listed' });
        linked += 1;
      }
      continue;
    }
    notify(`Adding ${listing.title || key}...`);
    const id = await addItem({
      boxId: box.id,
      name: listing.title || `eBay item ${key}`,
      description: listing.sku ? `eBay SKU: ${listing.sku}` : '',
      quantity: Number(listing.quantity) || 1,
      category: 'eBay',
      imageUri: listing.picture || null,
      ebayItemId: key,
      listingStatus: 'listed',
      listedPrice: Number(listing.price) || 0,
      listedAt: Date.now(),
    });
    byEbayId.set(key, { id, ebayItemId: key, listingStatus: 'listed', quantity: listing.quantity });
    listed += 1;
  }

  notify(`Recording ${orders.length} eBay order line(s)...`);
  let sales = 0;
  let duplicates = 0;

  for (const order of orders) {
    const key = itemKey(order.itemId);
    if (!key) continue;
    let item = byEbayId.get(key);

    if (!item) {
      const id = await addItem({
        boxId: box.id,
        name: order.title || `eBay item ${key}`,
        description: 'Imported from an eBay sale',
        quantity: Number(order.quantity) || 1,
        category: 'eBay',
        imageUri: order.picture || null,
        ebayItemId: key,
        listingStatus: 'ended',
      });
      item = { id, ebayItemId: key };
      byEbayId.set(key, item);
    }

    const result = await recordSale({
      itemId: item.id,
      quantity: Math.max(1, Number(order.quantity) || 1),
      channel: 'ebay',
      salePrice: Number(order.price) || 0,
      shippingCharged: Number(order.shippingCharged) || 0,
      fees: 0,
      shippingCost: 0,
      buyer: order.buyer || null,
      notes: order.orderId ? `eBay order ${order.orderId}` : null,
      soldDate: order.createdDate ? new Date(order.createdDate).getTime() : Date.now(),
      ebayOrderId: order.orderId || null,
      ebayTransactionId: order.transactionId || null,
    });

    if (result?.skipped) duplicates += 1;
    else sales += 1;
  }

  return { listings: listings.length, listed, linked, orders: orders.length, sales, duplicates, box };
};
