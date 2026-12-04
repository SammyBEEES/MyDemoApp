import * as Crypto from 'expo-crypto';

// Inventory data lives on the inventory server. Screen-level `initDB()` calls
// are kept as a no-op so nothing needs to open a local database.
export const initDB = async () => ({ type: 'server' });

export const getDB = () => null;

export const generateId = async () => {
  try {
    return await Crypto.randomUUID();
  } catch {
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
};
