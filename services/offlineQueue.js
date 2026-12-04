import AsyncStorage from '@react-native-async-storage/async-storage';

const QUEUE_KEY = 'inventory.pendingUploads.v1';

export const loadPendingUploads = async () => {
  try {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const savePendingUploads = async (entries) => {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(entries));
  return entries;
};

export const enqueuePendingUpload = async (entry) => {
  const entries = await loadPendingUploads();
  const next = [...entries.filter((existing) => existing.id !== entry.id), entry];
  return savePendingUploads(next);
};

export const updatePendingUpload = async (id, updates) => {
  const entries = await loadPendingUploads();
  const next = entries.map((entry) => (entry.id === id ? { ...entry, ...updates } : entry));
  return savePendingUploads(next);
};

export const removePendingUpload = async (id) => {
  const entries = await loadPendingUploads();
  return savePendingUploads(entries.filter((entry) => entry.id !== id));
};

export const clearPendingUploads = async () => {
  await AsyncStorage.removeItem(QUEUE_KEY);
  return [];
};
