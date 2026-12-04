import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import { addBox, addItem, addPurchase } from './inventoryRepo';
import { isQueueableError, serverReachable } from './inventoryApi';
import {
  deleteLocalFile,
  deletePhoto,
  deletePhotoList,
  isRemotePhoto,
  persistImage,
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

export const saveNewItem = async (item, imageUri) => {
  const id = item.id || (await newId());
  let uploadedUrl = null;

  if (await serverReachable()) {
    try {
      let imageUrl = imageUri || null;
      if (imageUri && !isRemotePhoto(imageUri)) {
        imageUrl = await persistImage(imageUri, 'item.jpg', 'items');
        uploadedUrl = imageUrl;
      }
      await addItem({ ...item, id, imageUri: imageUrl });
      return { id, queued: false };
    } catch (error) {
      if (!canQueue(error)) {
        if (uploadedUrl) await deletePhoto(uploadedUrl);
        throw error;
      }
    }
  } else if (Platform.OS === 'web') {
    throw offlineError();
  }

  // If the photo reached the cloud but the record did not, reuse its URL so a
  // retry cannot leave a broken reference or upload a duplicate.
  let queuedPhoto = uploadedUrl || imageUri || null;
  if (!uploadedUrl && imageUri && !isRemotePhoto(imageUri)) {
    queuedPhoto = await prepareLocalImage(imageUri, 'items');
  }

  await enqueuePendingUpload({
    id,
    kind: 'item',
    payload: { ...item, id },
    photo: queuedPhoto,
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
      let photo = entry.photo;
      if (photo && !isRemotePhoto(photo)) {
        photo = await uploadPreparedImage(photo, 'items');
        await updatePendingUpload(entry.id, { photo });
      }
      await addItem({ ...entry.payload, imageUri: photo || null });
      if (entry.photo && !isRemotePhoto(entry.photo)) {
        deleteLocalFile(entry.photo);
      }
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
  if (entry.kind === 'item' && entry.photo) {
    if (isRemotePhoto(entry.photo)) {
      await deletePhoto(entry.photo);
    } else {
      deleteLocalFile(entry.photo);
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
