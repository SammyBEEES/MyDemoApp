import { apiRequest } from './inventoryApi';

const BASE = '/api/inventory';

export const listFacebookCandidates = async () => {
  const data = await apiRequest(`${BASE}/facebook/candidates`);
  return Array.isArray(data) ? data : [];
};

export const getFacebookTranscript = async (thread) =>
  apiRequest(`${BASE}/facebook/transcript/${encodeURIComponent(thread)}`);

export const decideFacebookCandidate = async ({ thread, decision, price, address }) =>
  apiRequest(`${BASE}/facebook/decision`, {
    method: 'POST',
    body: { thread, decision, price, address },
  });

export const importFacebookKept = async (threads) =>
  apiRequest(`${BASE}/facebook/import-kept`, {
    method: 'POST',
    body: threads ? { threads } : {},
  });

export const createFacebookPurchase = async ({
  thread,
  name,
  amount,
  date,
  address,
  quantity,
  shipped,
  shippingCost,
  trackingNumber,
}) =>
  apiRequest(`${BASE}/facebook/create-purchase`, {
    method: 'POST',
    body: { thread, name, amount, date, address, quantity, shipped, shippingCost, trackingNumber },
  });

export const archiveFacebookThread = async (thread, imported = true) =>
  apiRequest(`${BASE}/facebook/archive`, { method: 'POST', body: { thread, imported } });

export const createFacebookSale = async ({
  thread,
  name,
  amount,
  date,
  quantity,
  shippingCost,
}) =>
  apiRequest(`${BASE}/facebook/create-sale`, {
    method: 'POST',
    body: { thread, name, amount, date, quantity, shippingCost },
  });
