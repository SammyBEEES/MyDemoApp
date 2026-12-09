import React, { useMemo, useState } from 'react';
import { View, Text, TextInput, ScrollView, Button, Share, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { Alert } from '../services/alert';
import { savePhotosToGallery } from '../services/gallery';
import { useTheme } from '../theme/ThemeProvider';

const DEFAULT_LOCATION = 'Auburn, MA';

export default function MarketplaceScreen({ route, navigation }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { item } = route.params || {};

  const [title, setTitle] = useState(item?.name || '');
  const [price, setPrice] = useState(
    item?.listedPrice ? String(item.listedPrice) : ''
  );
  const [location, setLocation] = useState(DEFAULT_LOCATION);
  const [savingPhotos, setSavingPhotos] = useState(false);
  const [description, setDescription] = useState(() => {
    const lines = [];
    if (item?.condition) lines.push(`Condition: ${item.condition}`);
    if (item?.description) lines.push(item.description);
    const setNumber = item?.specifics?.['Set Number'];
    if (setNumber) lines.push(`Set #${setNumber}`);
    return lines.join('\n');
  });

  const post = useMemo(() => {
    const parts = [title.trim()];
    if (description.trim()) parts.push('', description.trim());
    if (price.trim()) parts.push('', `$${price.trim()}`);
    if (location.trim()) parts.push(`Pickup in ${location.trim()}`);
    return parts.join('\n');
  }, [title, description, price, location]);

  const copy = async () => {
    await Clipboard.setStringAsync(post);
    Alert.alert('Copied', 'Paste it into your Facebook Marketplace listing.');
  };

  const savePhotos = async () => {
    if (savingPhotos) return;
    setSavingPhotos(true);
    try {
      const count = await savePhotosToGallery(
        item?.photos?.length ? item.photos : item?.imageUri ? [item.imageUri] : []
      );
      if (count === 0) Alert.alert('No photos', 'This item has no photos yet.');
      else Alert.alert('Saved', `${count} photo(s) saved to your gallery. Attach them in Facebook.`);
    } catch (error) {
      Alert.alert('Could not save photos', error.message || 'Try again.');
    } finally {
      setSavingPhotos(false);
    }
  };

  const share = async () => {
    try {
      await Share.share({ message: post, title: title.trim() });
    } catch {
      // user dismissed
    }
  };

  return (
    <ScrollView
      contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 32 }]}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.hint}>
        Facebook has no public API for Marketplace, so this prepares the post — copy it or
        share it to the Facebook app, then pick the photos.
      </Text>

      <Text style={styles.label}>Title</Text>
      <TextInput style={styles.input} value={title} onChangeText={setTitle} maxLength={100} />

      <View style={styles.row}>
        <View style={styles.half}>
          <Text style={styles.label}>Price (optional)</Text>
          <TextInput
            style={styles.input}
            value={price}
            onChangeText={setPrice}
            keyboardType="decimal-pad"
            placeholder="0.00"
            placeholderTextColor={colors.muted}
          />
        </View>
        <View style={styles.half}>
          <Text style={styles.label}>Pickup</Text>
          <TextInput style={styles.input} value={location} onChangeText={setLocation} />
        </View>
      </View>

      <Text style={styles.label}>Description</Text>
      <TextInput
        style={[styles.input, styles.descriptionInput]}
        value={description}
        onChangeText={setDescription}
        multiline
      />

      <Text style={styles.sectionTitle}>Preview</Text>
      <View style={styles.preview}>
        <Text style={styles.previewText}>{post}</Text>
      </View>

      <View style={styles.actions}>
        <Button title="Copy post text" onPress={copy} />
        <Button title="Share to Facebook" color="#1877F2" onPress={share} />
        <Button
          title={savingPhotos ? 'Saving photos...' : 'Save photos to gallery'}
          onPress={savePhotos}
          disabled={savingPhotos}
        />
      </View>
      <Text style={styles.footnote}>
        {item?.photos?.length
          ? `${item.photos.length} photo(s) are in this item — attach them in the Facebook app.`
          : 'No photos on this item yet.'}
      </Text>
    </ScrollView>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    container: { padding: 16, backgroundColor: colors.background },
    hint: { color: colors.muted, fontSize: 13, marginBottom: 14, lineHeight: 19 },
    label: { fontWeight: '600', color: colors.text, marginBottom: 6 },
    input: {
      backgroundColor: colors.inputBg,
      borderWidth: 1,
      borderColor: colors.border,
      color: colors.text,
      padding: 10,
      marginBottom: 10,
      borderRadius: 8,
    },
    descriptionInput: { minHeight: 110, textAlignVertical: 'top' },
    row: { flexDirection: 'row', gap: 12 },
    half: { flex: 1 },
    sectionTitle: {
      color: colors.muted,
      fontWeight: '700',
      fontSize: 13,
      textTransform: 'uppercase',
      letterSpacing: 0.8,
      marginTop: 8,
      marginBottom: 8,
    },
    preview: {
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      padding: 12,
      marginBottom: 14,
    },
    previewText: { color: colors.text, lineHeight: 20 },
    actions: { gap: 10 },
    footnote: { color: colors.muted, fontSize: 12, marginTop: 12, fontStyle: 'italic' },
  });
