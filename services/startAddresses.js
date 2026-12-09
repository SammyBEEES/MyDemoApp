import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'inventory.startAddresses';

// Saved "started from" locations for mileage tracking. Plain strings so they
// can be picked as chips or typed freely at any time.
export const loadStartAddresses = async () => {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter(Boolean) : [];
  } catch {
    return [];
  }
};

const persist = async (list) => {
  await AsyncStorage.setItem(KEY, JSON.stringify(list));
  return list;
};

export const addStartAddress = async (address) => {
  const value = String(address || '').trim();
  if (!value) return loadStartAddresses();
  const list = await loadStartAddresses();
  if (list.some((entry) => entry.toLowerCase() === value.toLowerCase())) return list;
  const next = [...list, value].slice(-10);
  return persist(next);
};

export const removeStartAddress = async (address) => {
  const list = await loadStartAddresses();
  const next = list.filter((entry) => entry !== address);
  return persist(next);
};

const HOME_KEY = 'inventory.homeAddress';

export const loadHomeAddress = async () => {
  try {
    return (await AsyncStorage.getItem(HOME_KEY)) || '';
  } catch {
    return '';
  }
};

export const saveHomeAddress = async (address) => {
  const value = String(address || '').trim();
  await AsyncStorage.setItem(HOME_KEY, value);
  return value;
};

const WORK_KEY = 'inventory.workAddress';

export const loadWorkAddress = async () => {
  try {
    return (await AsyncStorage.getItem(WORK_KEY)) || '';
  } catch {
    return '';
  }
};

export const saveWorkAddress = async (address) => {
  const value = String(address || '').trim();
  await AsyncStorage.setItem(WORK_KEY, value);
  return value;
};
