import { File, Paths } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';

const isRemote = (uri) => /^https?:\/\//i.test(uri || '');

// Downloads any remote photos and saves them to the device gallery, so they are
// available in Facebook Marketplace's photo picker.
export const savePhotosToGallery = async (photos) => {
  const list = (photos || []).filter(Boolean);
  if (list.length === 0) return 0;

  const permission = await MediaLibrary.requestPermissionsAsync();
  if (!permission.granted) {
    throw new Error('Photo library permission is needed to save the images.');
  }

  let saved = 0;
  for (let index = 0; index < list.length; index += 1) {
    const uri = list[index];
    let localUri = uri;

    if (isRemote(uri)) {
      const destination = new File(Paths.cache, `listing-${Date.now()}-${index}.jpg`);
      const file = await File.downloadFileAsync(uri, destination);
      localUri = file.uri;
    }

    await MediaLibrary.saveToLibraryAsync(localUri);
    saved += 1;
  }

  return saved;
};
