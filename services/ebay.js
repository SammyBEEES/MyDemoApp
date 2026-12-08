import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { getServerConfig } from './serverConfig';

const PROXY_PORT = 4000;

const getProxyHost = () => {
  const hostUri = Constants.expoConfig?.hostUri;
  const host = hostUri ? hostUri.split(':')[0] : '';
  if (host) return host;
  return Platform.OS === 'android' ? '10.0.2.2' : 'localhost';
};

const configuredProxyUrl = Constants.expoConfig?.extra?.ebayProxyUrl || '';
const inventoryUrl = (process.env.EXPO_PUBLIC_INVENTORY_URL || '').trim().replace(/\/+$/, '');

// The inventory server also hosts the eBay proxy routes. This is only a
// fallback; the configured server address wins (see getEbayProxyUrl).
export const EBAY_PROXY_URL =
  inventoryUrl || (__DEV__ ? `http://${getProxyHost()}:${PROXY_PORT}` : configuredProxyUrl);

// Resolve at call time, not at module load: the user can switch the server
// address in Settings (LAN IP -> tailnet IP -> HTTPS) and eBay calls must
// follow, instead of using the address baked into the bundle by .env.
export const getEbayProxyUrl = async () => {
  try {
    const { url } = await getServerConfig();
    const trimmed = (url || '').trim().replace(/\/+$/, '');
    if (trimmed) return trimmed;
  } catch {
    // fall through to the build-time default
  }
  if (!EBAY_PROXY_URL) {
    throw new Error('eBay proxy URL is not configured. Set the server address in Settings.');
  }
  return EBAY_PROXY_URL;
};

const request = async (url, options) => {
  try {
    return await fetch(url, options);
  } catch (cause) {
    const hint = url.startsWith('http://')
      ? ' If the app is opened over https, the server address must be https too (browsers block mixed content).'
      : '';
    throw new Error(`Could not reach ${url}: ${cause.message}.${hint}`);
  }
};

export const getEbayListings = async (kind = 'active') => {
  const base = await getEbayProxyUrl();
  const query = kind === 'active' ? '' : `?kind=${encodeURIComponent(kind)}`;
  const res = await request(`${base}/api/ebay/listings${query}`);
  if (!res.ok) throw new Error('Failed to fetch listings');
  return res.json();
};

export const getEbayItem = async (itemId) => {
  const base = await getEbayProxyUrl();
  const res = await request(`${base}/api/ebay/item/${itemId}`);
  if (!res.ok) throw new Error('Failed to fetch item');
  return res.json();
};

export const reviseEbayInventory = async (itemId, quantity) => {
  const base = await getEbayProxyUrl();
  const res = await request(`${base}/api/ebay/revise`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ itemId, quantity }),
  });
  if (!res.ok) throw new Error('Failed to revise');
  return res.json();
};

export const getEbayOrders = async () => {
  const base = await getEbayProxyUrl();
  const url = `${base}/api/ebay/orders`;
  const res = await request(url);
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

const listingPost = async (path, payload) => {
  const base = await getEbayProxyUrl();
  const res = await request(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, ...data };
};

// Validates a listing with eBay without creating it (VerifyAddFixedPriceItem).
export const verifyEbayListing = async (payload) => listingPost('/api/ebay/verify-list', payload);

// Creates the listing (AddFixedPriceItem) and marks the item as listed.
export const publishEbayListing = async (payload) => listingPost('/api/ebay/list', payload);
