import * as Crypto from 'expo-crypto';

// Inventory data lives on the inventory server on every platform. This
// web-specific file avoids pulling native-only modules into the web bundle.
export const initDB = async () => ({ type: 'server' });

export const getDB = () => null;

export const generateId = async () => {
  try {
    return await Crypto.randomUUID();
  } catch {
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
};
