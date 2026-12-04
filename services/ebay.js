import Constants from 'expo-constants';
import { Platform } from 'react-native';

const PROXY_PORT = 4000;

const getProxyHost = () => {
  const hostUri = Constants.expoConfig?.hostUri;
  const host = hostUri ? hostUri.split(':')[0] : '';
  if (host) return host;
  return Platform.OS === 'android' ? '10.0.2.2' : 'localhost';
};

const configuredProxyUrl = Constants.expoConfig?.extra?.ebayProxyUrl || '';
const inventoryUrl = (process.env.EXPO_PUBLIC_INVENTORY_URL || '').trim().replace(/\/+$/, '');

// The inventory server also hosts the eBay proxy routes, so use the same
// address. Fall back to the dev machine for older setups.
export const EBAY_PROXY_URL =
  inventoryUrl || (__DEV__ ? `http://${getProxyHost()}:${PROXY_PORT}` : configuredProxyUrl);

const ensureProxyConfigured = () => {
  if (!EBAY_PROXY_URL) {
    throw new Error(
      'eBay proxy URL is not configured. Set EXPO_PUBLIC_INVENTORY_URL in .env.'
    );
  }
};

export const getEbayListings = async () => {
  ensureProxyConfigured();
  const res = await fetch(`${EBAY_PROXY_URL}/api/ebay/listings`);
  if (!res.ok) throw new Error('Failed to fetch listings');
  return res.json();
};

export const getEbayItem = async (itemId) => {
  ensureProxyConfigured();
  const res = await fetch(`${EBAY_PROXY_URL}/api/ebay/item/${itemId}`);
  if (!res.ok) throw new Error('Failed to fetch item');
  return res.json();
};

export const reviseEbayInventory = async (itemId, quantity) => {
  ensureProxyConfigured();
  const res = await fetch(`${EBAY_PROXY_URL}/api/ebay/revise`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ itemId, quantity }),
  });
  if (!res.ok) throw new Error('Failed to revise');
  return res.json();
};

export const getEbayOrders = async () => {
  ensureProxyConfigured();
  const url = `${EBAY_PROXY_URL}/api/ebay/orders`;
  const res = await fetch(url);
  const contentType = res.headers.get('content-type') || 'unknown content type';
  const body = await res.text();
  let data;

  try {
    data = JSON.parse(body);
  } catch {
    throw new Error(
      `The eBay proxy at ${url} returned HTTP ${res.status} with ${contentType}, not JSON. Check that the proxy is running at this address.`
    );
  }

  if (!res.ok) throw new Error(data.error || `eBay proxy request failed (HTTP ${res.status})`);
  return data;
};
