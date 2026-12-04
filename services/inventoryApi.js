import { getServerConfig } from './serverConfig';

const trimUrl = (url) => (url || '').trim().replace(/\/+$/, '');
const DEFAULT_TIMEOUT = 8000;

export const fetchWithTimeout = async (url, options = {}, timeout = DEFAULT_TIMEOUT) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

const networkError = (message) => {
  const error = new Error(message);
  error.isNetwork = true;
  return error;
};

const parseBody = async (response) => {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export const testServerConnection = async (url, key) => {
  const base = trimUrl(url);
  if (!base) throw new Error('Enter the server URL.');
  if (!key?.trim()) throw new Error('Enter the server key.');

  let response;
  try {
    response = await fetchWithTimeout(
      `${base}/api/inventory/health`,
      { headers: { 'x-inventory-key': key.trim() } },
      5000
    );
  } catch {
    throw networkError(
      `Could not reach ${base}. Check the URL, Wi-Fi, and that the server is running.`
    );
  }

  const data = await parseBody(response);
  if (response.status === 401) throw new Error('The server key is incorrect.');
  if (!response.ok) throw new Error(data?.error || `Server returned ${response.status}.`);
  return data;
};

export const apiRequest = async (path, { method = 'GET', body, timeout = DEFAULT_TIMEOUT } = {}) => {
  const { url, key } = await getServerConfig();
  let response;
  try {
    response = await fetchWithTimeout(
      `${trimUrl(url)}${path}`,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-inventory-key': key,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      timeout
    );
  } catch {
    throw networkError('Could not reach the inventory server. Check that the server is running.');
  }

  const data = await parseBody(response);
  if (response.status === 401) {
    const error = new Error('The server key was rejected. Update it in Settings.');
    error.status = 401;
    throw error;
  }
  if (!response.ok) {
    const error = new Error(data?.error || `Server error (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data;
};

export const isQueueableError = (error) =>
  Boolean(error?.isNetwork || (error?.status && error.status >= 500));

let reachabilityCache = { at: 0, value: false };

export const serverReachable = async (force = false) => {
  if (!force && Date.now() - reachabilityCache.at < 5000) {
    return reachabilityCache.value;
  }
  const { url, key } = await getServerConfig();
  try {
    const response = await fetchWithTimeout(
      `${trimUrl(url)}/api/inventory/health`,
      { headers: { 'x-inventory-key': key } },
      3000
    );
    if (response.status === 401) {
      const error = new Error('The server key was rejected. Update it in Settings.');
      error.status = 401;
      throw error;
    }
    reachabilityCache = { at: Date.now(), value: response.ok };
    return response.ok;
  } catch (error) {
    if (error?.status === 401) throw error;
    reachabilityCache = { at: Date.now(), value: false };
    return false;
  }
};
