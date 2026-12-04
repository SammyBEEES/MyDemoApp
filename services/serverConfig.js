import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

const URL_KEY = 'inventory.serverUrl';
const KEY_KEY = 'inventory.serverKey';

const ENV_URL = (process.env.EXPO_PUBLIC_INVENTORY_URL || '').trim();
const ENV_KEY = (process.env.EXPO_PUBLIC_INVENTORY_KEY || '').trim();

let cached = null;

const trimUrl = (url) => (url || '').trim().replace(/\/+$/, '');

export const getDefaultServerUrl = () => {
  // On web the page origin tells us exactly how this app was reached. The
  // tailscale-serve proxy serves both the app and /api from one HTTPS origin,
  // so any other scheme/port would be blocked as mixed content.
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.hostname) {
    const { protocol, hostname } = window.location;
    return protocol === 'https:' ? `https://${hostname}` : `http://${hostname}:4000`;
  }
  // In Expo Go, hostUri is the dev server we actually connected through, which
  // follows the LAN/tailnet address instead of a build-time constant.
  const hostUri = Constants.expoConfig?.hostUri;
  const host = hostUri ? hostUri.split(':')[0] : '';
  if (host) return `http://${host}:4000`;
  if (ENV_URL) return trimUrl(ENV_URL);
  return Platform.OS === 'android' ? 'http://10.0.2.2:4000' : 'http://localhost:4000';
};

export const getDefaultServerKey = () => ENV_KEY;

export const loadServerConfig = async () => {
  if (cached) return cached;
  try {
    const [url, key] = await Promise.all([
      AsyncStorage.getItem(URL_KEY),
      AsyncStorage.getItem(KEY_KEY),
    ]);
    cached = {
      url: trimUrl(url || getDefaultServerUrl()),
      key: (key || ENV_KEY || '').trim(),
    };
  } catch {
    cached = { url: getDefaultServerUrl(), key: ENV_KEY };
  }
  return cached;
};

export const getServerConfig = async () => {
  const config = cached || (await loadServerConfig());
  if (!config.url || !config.key) {
    throw new Error('Server is not configured. Open Settings to add the server URL and key.');
  }
  return config;
};

export const saveServerConfig = async ({ url, key }) => {
  cached = { url: trimUrl(url), key: (key || '').trim() };
  await AsyncStorage.multiSet([
    [URL_KEY, cached.url],
    [KEY_KEY, cached.key],
  ]);
  return cached;
};

export const clearServerConfig = async () => {
  // Return an empty config so the app treats the server as unconfigured and
  // shows the setup screen. The screen still pre-fills the defaults, but the
  // stored/active config must be blank or "Change Server" appears to do nothing.
  cached = { url: '', key: '' };
  await AsyncStorage.multiRemove([URL_KEY, KEY_KEY]);
  return cached;
};
