import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import { addBox, addItem, addPurchase } from './inventoryRepo';
import { isQueueableError, serverReachable } from './inventoryApi';
import {
  deleteLocalFile,
  deletePhoto,
  deletePhotoList,
  isRemotePhoto,
  prepareLocalImage,
  uploadPhotoList,
  uploadPreparedImage,
} from './imageStorage';
import {
  enqueuePendingUpload,
  loadPendingUploads,
  removePendingUpload,
  updatePendingUpload,
} from './offlineQueue';

const newId = async () => {
  try {
    return await Crypto.randomUUID();
  } catch {
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
};

const canQueue = (error) => Platform.OS !== 'web' && isQueueableError(error);

const offlineError = () =>
  new Error('The server is unreachable. Check that the Orange Pi is on and reachable, then try again.');

export const saveNewBox = async (box) => {
  const id = box.id || (await newId());
  if (await serverReachable()) {
    try {
      await addBox({ ...box, id });
      return { id, queued: false };
    } catch (error) {
      if (!canQueue(error)) throw error;
    }
  } else if (Platform.OS === 'web') {
    throw offlineError();
  }
  await enqueuePendingUpload({
    id,
    kind: 'box',
    payload: { ...box, id },
    createdAt: Date.now(),
  });
  return { id, queued: true };
};

export const saveNewItem = async (item, photoArg) => {
  const id = item.id || (await newId());
  // Accepts a single uri (legacy) or a list of photos.
  const photos = (Array.isArray(photoArg) ? photoArg : [photoArg]).filter(Boolean);
  let uploadedUris = [];
  let newlyUploaded = [];

  if (await serverReachable()) {
    try {
      const result = await uploadPhotoList(photos, 'items');
      uploadedUris = result.uris;
      newlyUploaded = result.newlyUploaded;
      await addItem({
        ...item,
        id,
        imageUri: uploadedUris[0] || null,
        photoUris: uploadedUris,
      });
      return { id, queued: false };
    } catch (error) {
      if (!canQueue(error)) {
        if (newlyUploaded.length > 0) await deletePhotoList(newlyUploaded);
        throw error;
      }
    }
  } else if (Platform.OS === 'web') {
    throw offlineError();
  }

  // If photos reached the cloud but the record did not, reuse their URLs so a
  // retry cannot leave broken references or upload duplicates.
  let queuedPhotos = [];
  if (uploadedUris.length > 0) {
    queuedPhotos = uploadedUris;
  } else {
    for (const uri of photos) {
      queuedPhotos.push(isRemotePhoto(uri) ? uri : await prepareLocalImage(uri, 'items'));
    }
  }

  await enqueuePendingUpload({
    id,
    kind: 'item',
    payload: { ...item, id },
    photos: queuedPhotos,
    createdAt: Date.now(),
  });
  return { id, queued: true };
};

export const saveNewPurchase = async (purchase, photos) => {
  const id = purchase.id || (await newId());
  let uploadedUris = null;
  let newlyUploaded = [];

  if (await serverReachable()) {
    try {
      const { uris, newlyUploaded: newUploads } = await uploadPhotoList(photos, 'purchases');
      uploadedUris = uris;
      newlyUploaded = newUploads;
      await addPurchase({ ...purchase, id, photoUris: uris });
      return { id, queued: false };
    } catch (error) {
      if (!canQueue(error)) {
        if (newlyUploaded.length > 0) await deletePhotoList(newlyUploaded);
        throw error;
      }
    }
  } else if (Platform.OS === 'web') {
    throw offlineError();
  }

  let queuedPhotos = [];
  if (uploadedUris) {
    // Photos uploaded but the record did not; reuse the uploaded URLs.
    queuedPhotos = uploadedUris;
  } else {
    for (const uri of photos) {
      if (!uri) continue;
      queuedPhotos.push(isRemotePhoto(uri) ? uri : await prepareLocalImage(uri, 'purchases'));
    }
  }

  await enqueuePendingUpload({
    id,
    kind: 'purchase',
    payload: { ...purchase, id },
    photos: queuedPhotos,
    createdAt: Date.now(),
  });
  return { id, queued: true };
};

export const syncPendingUploads = async () => {
  const online = await serverReachable(true);
  if (!online) {
    throw new Error(
      'The server is unreachable. Check that the Orange Pi is on and reachable, then try again.'
    );
  }

  const queued = await loadPendingUploads();
  const kindOrder = { box: 0, purchase: 1, item: 2 };
  const entries = [...queued].sort(
    (a, b) =>
      (kindOrder[a.kind] ?? 3) - (kindOrder[b.kind] ?? 3) ||
      (a.createdAt || 0) - (b.createdAt || 0)
  );
  let synced = 0;

  for (const entry of entries) {
    if (entry.kind === 'box') {
      await addBox(entry.payload);
    } else if (entry.kind === 'item') {
      const photos = Array.isArray(entry.photos)
        ? [...entry.photos]
        : entry.photo
          ? [entry.photo]
          : [];
      const uris = [];
      for (let index = 0; index < photos.length; index += 1) {
        const original = photos[index];
        if (!original) continue;
        if (isRemotePhoto(original)) {
          uris.push(original);
          continue;
        }
        const uploaded = await uploadPreparedImage(original, 'items');
        photos[index] = uploaded;
        await updatePendingUpload(entry.id, { photos });
        deleteLocalFile(original);
        uris.push(uploaded);
      }
      await addItem({ ...entry.payload, imageUri: uris[0] || null, photoUris: uris });
    } else if (entry.kind === 'purchase') {
      const photos = Array.isArray(entry.photos) ? [...entry.photos] : [];
      const uris = [];
      for (let index = 0; index < photos.length; index += 1) {
        const original = photos[index];
        if (!original) continue;
        if (isRemotePhoto(original)) {
          uris.push(original);
          continue;
        }
        const uploaded = await uploadPreparedImage(original, 'purchases');
        photos[index] = uploaded;
        await updatePendingUpload(entry.id, { photos });
        deleteLocalFile(original);
        uris.push(uploaded);
      }
      await addPurchase({ ...entry.payload, photoUris: uris });
    }

    await removePendingUpload(entry.id);
    synced += 1;
  }

  return { synced, remaining: (await loadPendingUploads()).length };
};

export const discardPendingUpload = async (entry) => {
  if (entry.kind === 'item') {
    const photos = Array.isArray(entry.photos) ? entry.photos : entry.photo ? [entry.photo] : [];
    for (const photo of photos) {
      if (isRemotePhoto(photo)) {
        await deletePhoto(photo);
      } else {
        deleteLocalFile(photo);
      }
    }
  }
  if (entry.kind === 'purchase') {
    for (const photo of entry.photos || []) {
      if (isRemotePhoto(photo)) {
        await deletePhoto(photo);
      } else {
        deleteLocalFile(photo);
      }
    }
  }
  await removePendingUpload(entry.id);
};
