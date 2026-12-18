import { apiRequest, isQueueableError } from './inventoryApi';
import { readCache, writeCache } from './inventoryCache';
import { loadPendingUploads } from './offlineQueue';

const INVENTORY = '/api/inventory';
const encode = (value) => encodeURIComponent(value);

const byCreatedDesc = (a, b) => (b.createdAt || 0) - (a.createdAt || 0);

const readThrough = async (key, loader) => {
  try {
    const data = await loader();
    await writeCache(key, data);
    return data;
  } catch (error) {
    if (!isQueueableError(error)) throw error;
    const cached = await readCache(key);
    return Array.isArray(cached) ? cached : [];
  }
};

const pendingItemObjects = (pending) =>
  pending
    .filter((entry) => entry.kind === 'item')
    .map((entry) => ({
      ...entry.payload,
      id: entry.id,
      imageUri: entry.photo || null,
      pending: true,
      createdAt: entry.createdAt,
      updatedAt: entry.createdAt,
      shippingStatus: entry.payload.shippingStatus || 'pending',
    }));

const pendingBoxObjects = (pending) =>
  pending
    .filter((entry) => entry.kind === 'box')
    .map((entry) => ({
      ...entry.payload,
      id: entry.id,
      pending: true,
      createdAt: entry.createdAt,
      updatedAt: entry.createdAt,
    }));

const pendingPurchaseObjects = (pending) =>
  pending
    .filter((entry) => entry.kind === 'purchase')
    .map((entry) => ({
      ...entry.payload,
      id: entry.id,
      photoUris: Array.isArray(entry.photos) ? entry.photos : [],
      itemCount: 0,
      totalUnits: 0,
      pending: true,
      createdAt: entry.createdAt,
      updatedAt: entry.createdAt,
    }));

const mergeById = (synced, pending) => {
  const map = new Map();
  for (const item of pending) map.set(item.id, item);
  for (const item of synced) map.set(item.id, item);
  return [...map.values()];
};

export const getAllBoxes = async () => {
  const boxes = await readThrough('boxes', () => apiRequest(`${INVENTORY}/boxes`));
  const pending = await loadPendingUploads();
  return mergeById(boxes, pendingBoxObjects(pending)).sort(byCreatedDesc);
};

export const addBox = async (box) => {
  const data = await apiRequest(`${INVENTORY}/boxes`, { method: 'POST', body: box });
  return data.id;
};

export const updateBox = async (id, updates) =>
  apiRequest(`${INVENTORY}/boxes/${encode(id)}`, { method: 'PATCH', body: updates });

export const getBoxById = async (id) => {
  const boxes = await getAllBoxes();
  return boxes.find((box) => box.id === id) || null;
};

export const getAllItems = async () => {
  const items = await readThrough('items', () => apiRequest(`${INVENTORY}/items`));
  const pending = await loadPendingUploads();
  return mergeById(items, pendingItemObjects(pending)).sort(byCreatedDesc);
};

export const getItemsByBoxId = async (boxId) => {
  const items = await getAllItems();
  return items.filter((item) => item.boxId === boxId);
};

export const getItemsByShippingStatus = async (status) => {
  const items = await getAllItems();
  return items.filter((item) => item.shippingStatus === status);
};

export const addItem = async (item) => {
  const data = await apiRequest(`${INVENTORY}/items`, { method: 'POST', body: item });
  return data.id;
};

export const getItemById = async (id) => {
  const items = await getAllItems();
  return items.find((item) => item.id === id) || null;
};

export const getAllItemsIncludingSold = async () => {
  const data = await apiRequest(`${INVENTORY}/items?includeSold=true`);
  return Array.isArray(data) ? data : [];
};

export const findItemByBarcode = async (barcode) => {
  const code = String(barcode || '').trim();
  if (!code) return null;
  const results = await searchItems(code);
  return (
    results.find((item) => String(item.barcode || '').trim() === code) ||
    results.find((item) => String(item.ebaySku || '').trim() === code) ||
    null
  );
};

export const searchItems = async (term) => {
  const query = (term || '').trim();
  if (!query) return [];
  const data = await apiRequest(`${INVENTORY}/items?q=${encodeURIComponent(query)}`);
  return Array.isArray(data) ? data : [];
};

// Records a sale, decrements the item's quantity and marks it sold when the
// remaining quantity reaches zero. Returns { sale, item }.
export const recordSale = async (sale) =>
  apiRequest(`${INVENTORY}/sales`, { method: 'POST', body: sale });

export const getSales = async (options = {}) => {
  const suffix = options.itemId ? `?itemId=${encodeURIComponent(options.itemId)}` : '';
  const data = await apiRequest(`${INVENTORY}/sales${suffix}`);
  return Array.isArray(data) ? data : [];
};

const ITEM_UPDATE_FIELDS = [
  'name',
  'description',
  'quantity',
  'location',
  'category',
  'barcode',
  'imageUri',
  'boxId',
  'purchaseId',
  'synced',
  'ebayItemId',
  'ebaySku',
  'shippingStatus',
];

export const updateItem = async (id, updates) => {
  const body = {};
  for (const key of ITEM_UPDATE_FIELDS) {
    if (updates[key] !== undefined) body[key] = updates[key];
  }
  return apiRequest(`${INVENTORY}/items/${encode(id)}`, { method: 'PATCH', body });
};

export const linkItemToEbay = async (itemId, ebayItemId, ebaySku) =>
  updateItem(itemId, { ebayItemId, ebaySku });

export const moveAllItemsFromBox = async (fromBoxId, toBoxId) => {
  if (!fromBoxId || !toBoxId || fromBoxId === toBoxId) return;
  await apiRequest(`${INVENTORY}/boxes/move-items`, {
    method: 'POST',
    body: { fromBoxId, toBoxId },
  });
};

export const checkMileage = async () => apiRequest(`${INVENTORY}/mileage/check`);

export const calculateMileage = async (from, to, options = {}) => {
  const params = new URLSearchParams({ from, to });
  if (options.end) {
    params.set('end', options.end);
    if (options.subtract) params.set('subtract', 'true');
  } else {
    params.set('roundtrip', options.roundTrip === false ? 'false' : 'true');
  }
  // Geocoding is rate-limited server-side, so allow well beyond the default 8s.
  return apiRequest(`${INVENTORY}/geo/route?${params.toString()}`, { timeout: 30000 });
};

export const setItemsFacebookListed = async (ids, listed) =>
  apiRequest(`${INVENTORY}/items/facebook-listed`, {
    method: 'POST',
    body: { ids, listed },
  });

export const setBoxFacebookListed = async (boxId, listed) =>
  apiRequest(`${INVENTORY}/boxes/${encode(boxId)}/facebook-listed`, {
    method: 'POST',
    body: { listed },
  });

export const deleteItem = async (id) =>
  apiRequest(`${INVENTORY}/items/${encode(id)}`, { method: 'DELETE' });

export const getPurchases = async () => {
  const purchases = await readThrough('purchases', () => apiRequest(`${INVENTORY}/purchases`));
  const pending = await loadPendingUploads();
  const pendingItems = pendingItemObjects(pending);
  const pendingPurchases = pendingPurchaseObjects(pending);

  const map = new Map();
  for (const purchase of pendingPurchases) map.set(purchase.id, purchase);
  for (const purchase of purchases) map.set(purchase.id, purchase);

  for (const item of pendingItems) {
    if (!item.purchaseId) continue;
    const purchase = map.get(item.purchaseId);
    if (!purchase) continue;
    map.set(item.purchaseId, {
      ...purchase,
      itemCount: (purchase.itemCount || 0) + 1,
      totalUnits: (purchase.totalUnits || 0) + (parseInt(item.quantity, 10) || 0),
    });
  }

  return [...map.values()].sort(
    (a, b) =>
      (b.purchaseDate || 0) - (a.purchaseDate || 0) ||
      (b.createdAt || 0) - (a.createdAt || 0)
  );
};

export const getPurchaseById = async (id) => {
  const purchases = await getPurchases();
  return purchases.find((purchase) => purchase.id === id) || null;
};

export const getItemsByPurchaseId = async (purchaseId) => {
  const items = await getAllItems();
  return items.filter((item) => item.purchaseId === purchaseId);
};

export const getPurchaseForItem = async (itemId) => {
  const item = await getItemById(itemId);
  if (!item || !item.purchaseId) return null;
  return getPurchaseById(item.purchaseId);
};

export const getUnassignedItems = async () => {
  const items = await getAllItems();
  return items.filter((item) => !item.purchaseId);
};

export const addPurchase = async (purchase) => {
  const data = await apiRequest(`${INVENTORY}/purchases`, { method: 'POST', body: purchase });
  return data.id;
};

const PURCHASE_UPDATE_FIELDS = [
  'name',
  'cost',
  'quantity',
  'distanceDriven',
  'purchaseDate',
  'supplier',
  'notes',
  'photoUris',
  'shipped',
  'shippingCost',
  'trackingNumber',
];

export const updatePurchase = async (id, updates) => {
  const body = {};
  for (const key of PURCHASE_UPDATE_FIELDS) {
    if (updates[key] !== undefined) body[key] = updates[key];
  }
  return apiRequest(`${INVENTORY}/purchases/${encode(id)}`, { method: 'PATCH', body });
};

export const deletePurchase = async (id) =>
  apiRequest(`${INVENTORY}/purchases/${encode(id)}`, { method: 'DELETE' });

export const assignItemsToPurchase = async (itemIds, purchaseId) => {
  if (!itemIds || itemIds.length === 0) return;
  await apiRequest(`${INVENTORY}/items/assign-purchase`, {
    method: 'POST',
    body: { itemIds, purchaseId },
  });
};
