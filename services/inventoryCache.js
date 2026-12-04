import AsyncStorage from '@react-native-async-storage/async-storage';

const PREFIX = 'inventory.cache.v2.';

export const readCache = async (key) => {
  try {
    const raw = await AsyncStorage.getItem(`${PREFIX}${key}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

export const writeCache = async (key, value) => {
  try {
    await AsyncStorage.setItem(`${PREFIX}${key}`, JSON.stringify(value));
  } catch {
    // Caching is best-effort.
  }
};
