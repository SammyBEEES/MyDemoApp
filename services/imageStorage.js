import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat, manipulateAsync } from 'expo-image-manipulator';
import { getServerConfig } from './serverConfig';
import { apiRequest, fetchWithTimeout } from './inventoryApi';

const QUALITY = {
  items: { maxDimension: 1600, compression: 0.7 },
  purchases: { maxDimension: 1280, compression: 0.6 },
  uploads: { maxDimension: 1600, compression: 0.7 },
};

export const isRemotePhoto = (uri) =>
  /^https?:\/\//i.test(uri || '') || /^data:image\//i.test(uri || '');

const compressImage = async (uri, { maxDimension, compression }) => {
  try {
    const context = ImageManipulator.manipulate(uri, {
      maxWidth: maxDimension,
      maxHeight: maxDimension,
    });
    let rendered = await context.renderAsync();
    if (Math.max(rendered.width, rendered.height) > maxDimension) {
      const scale = maxDimension / Math.max(rendered.width, rendered.height);
      context
        .reset()
        .resize({
          width: Math.round(rendered.width * scale),
          height: Math.round(rendered.height * scale),
        });
      rendered = await context.renderAsync();
    }
    const saved = await rendered.saveAsync({
      compress: compression,
      format: SaveFormat.JPEG,
    });
    return saved.uri;
  } catch {
    try {
      const fallback = await manipulateAsync(
        uri,
        [{ resize: { width: maxDimension } }],
        { compress: compression, format: SaveFormat.JPEG }
      );
      return fallback.uri;
    } catch {
      return uri;
    }
  }
};

const postImage = async (uri, folder) => {
  const { url, key } = await getServerConfig();
  const form = new FormData();

  if (Platform.OS === 'web') {
    const blob = await (await fetch(uri)).blob();
    form.append('file', blob, `${folder}.jpg`);
  } else {
    form.append('file', {
      uri,
      name: `${folder}.jpg`,
      type: 'image/jpeg',
    });
  }

  let response;
  try {
    response = await fetchWithTimeout(
      `${url}/api/inventory/uploads`,
      {
        method: 'POST',
        headers: { 'x-inventory-key': key },
        body: form,
      },
      20000
    );
  } catch {
    const error = new Error(
      'Could not upload the photo. Check that the server is running and reachable.'
    );
    error.isNetwork = true;
    throw error;
  }

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok || !data?.url) {
    const error = new Error(data?.error || `Photo upload failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data.url;
};

const uploadLocalImage = async (uri, folder) => {
  const quality = QUALITY[folder] || QUALITY.uploads;
  const compressedUri = await compressImage(uri, quality);
  return postImage(compressedUri, folder);
};

export const prepareLocalImage = async (uri, folder = 'uploads') => {
  if (!uri) return null;
  if (Platform.OS === 'web') return uri;
  const quality = QUALITY[folder] || QUALITY.uploads;
  const compressedUri = await compressImage(uri, quality);
  const pendingDir = new Directory(Paths.document, 'pending');
  if (!pendingDir.exists) {
    pendingDir.create({ intermediates: true });
  }
  const destination = new File(
    pendingDir,
    `${Date.now()}_${Math.random().toString(36).slice(2, 10)}.jpg`
  );
  await new File(compressedUri).copy(destination);
  return destination.uri;
};

export const deleteLocalFile = (uri) => {
  if (Platform.OS === 'web' || !uri || !uri.startsWith('file://')) return;
  try {
    new File(uri).delete();
  } catch {
    // Already removed.
  }
};

export const uploadPreparedImage = async (uri, folder = 'uploads') => postImage(uri, folder);

export const persistImage = async (uri, fallbackName = 'photo.jpg', folder = 'uploads') => {
  if (!uri) return null;
  if (isRemotePhoto(uri)) return uri;
  return uploadLocalImage(uri, folder);
};

export const uploadPhotoList = async (uris = [], folder = 'purchases') => {
  const newlyUploaded = [];
  try {
    // Upload in parallel: photos are independent and each round trip is slow.
    const uploaded = await Promise.all(
      (uris || []).map(async (uri) => {
        if (!uri) return null;
        if (isRemotePhoto(uri)) return uri;
        const url = await uploadLocalImage(uri, folder);
        newlyUploaded.push(url);
        return url;
      })
    );
    return { uris: uploaded.filter(Boolean), newlyUploaded };
  } catch (error) {
    await deletePhotoList(newlyUploaded);
    throw error;
  }
};

export const deletePhoto = async (url) => {
  if (!url || !isRemotePhoto(url)) return;
  try {
    await apiRequest('/api/inventory/uploads/delete', { method: 'POST', body: { url } });
  } catch {
    // The server treats non-upload URLs as a no-op; ignore cleanup failures.
  }
};

export const deletePhotoList = async (urls = []) => {
  for (const url of urls) {
    await deletePhoto(url);
  }
};
