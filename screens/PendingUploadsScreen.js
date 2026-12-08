import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, Button, StyleSheet, Image } from 'react-native';
import { Alert } from '../services/alert';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { loadPendingUploads } from '../services/offlineQueue';
import { discardPendingUpload, syncPendingUploads } from '../services/capture';
import { isRemotePhoto } from '../services/imageStorage';
import { useTheme } from '../theme/ThemeProvider';

const KIND_LABELS = {
  box: 'Box',
  item: 'Item',
  purchase: 'Purchase',
};

const fileName = (entry) => {
  if (entry.kind === 'item') return (entry.photos || [])[0] || entry.photo;
  if (entry.kind === 'purchase') return (entry.photos || [])[0];
  return null;
};

export default function PendingUploadsScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const pending = await loadPendingUploads();
    setEntries(pending);
    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const sync = async () => {
    if (busy || entries.length === 0) return;
    setBusy(true);
    setError('');
    try {
      const result = await syncPendingUploads();
      await load();
      Alert.alert(
        'Sync complete',
        result.remaining > 0
          ? `${result.synced} uploaded. ${result.remaining} still waiting.`
          : `${result.synced} uploaded. All caught up.`
      );
    } catch (syncError) {
      setError(
        syncError.message ||
          'Could not reach the server. Check that the Orange Pi is on and reachable.'
      );
    } finally {
      setBusy(false);
    }
  };

  const discard = (entry) => {
    Alert.alert('Discard this upload?', 'It will be removed from this phone and never reach the server.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: async () => {
          await discardPendingUpload(entry);
          load();
        },
      },
    ]);
  };

  const renderItem = ({ item }) => {
    const photo = fileName(item);
    const name = item.payload?.name?.trim() || 'Untitled';
    return (
      <View style={styles.card}>
        {photo ? (
          <Image source={{ uri: photo }} style={styles.thumb} />
        ) : (
          <View style={styles.thumbPlaceholder} />
        )}
        <View style={styles.info}>
          <Text style={styles.kind}>{KIND_LABELS[item.kind] || 'Record'}</Text>
          <Text style={styles.name}>{name}</Text>
          <Text style={styles.meta}>
            Saved {new Date(item.createdAt).toLocaleString()}
            {item.kind === 'purchase'
              ? ` • ${(item.photos || []).length} photo(s)`
              : ''}
            {item.kind === 'item' && photo ? ' • 1 photo' : ''}
          </Text>
          {photo && !isRemotePhoto(photo) ? (
            <Text style={styles.local}>Photo stored on this phone</Text>
          ) : null}
          <TouchableOpacity onPress={() => discard(item)} style={styles.discard}>
            <Text style={styles.discardText}>Discard</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Pending Uploads</Text>
        <Text style={styles.subtitle}>
          Captured on this phone while the server was unreachable. Sync when it's back.
        </Text>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button
          title={busy ? 'Syncing...' : `Sync Now${entries.length ? ` (${entries.length})` : ''}`}
          onPress={sync}
          disabled={busy || entries.length === 0}
        />
      </View>
      {loading ? (
        <Text style={styles.message}>Loading...</Text>
      ) : entries.length === 0 ? (
        <Text style={styles.empty}>Nothing waiting to upload.</Text>
      ) : (
        <FlatList
          data={entries}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
        />
      )}
    </View>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: { padding: 16, gap: 8 },
    title: { fontSize: 22, fontWeight: '700', color: colors.text },
    subtitle: { color: colors.muted, lineHeight: 20 },
    error: { color: '#b00020', lineHeight: 20 },
    list: { paddingHorizontal: 16, paddingTop: 4 },
    card: {
      flexDirection: 'row',
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      padding: 12,
      marginBottom: 12,
    },
    thumb: { width: 64, height: 64, borderRadius: 8, marginRight: 12 },
    thumbPlaceholder: {
      width: 64,
      height: 64,
      borderRadius: 8,
      marginRight: 12,
      backgroundColor: colors.thumb,
    },
    info: { flex: 1 },
    kind: {
      color: colors.primary,
      fontSize: 12,
      fontWeight: '700',
      textTransform: 'uppercase',
      letterSpacing: 0.6,
    },
    name: { color: colors.text, fontSize: 16, fontWeight: '700', marginTop: 2 },
    meta: { color: colors.muted, fontSize: 13, marginTop: 2 },
    local: { color: colors.muted, fontSize: 12, fontStyle: 'italic', marginTop: 2 },
    discard: { marginTop: 8, alignSelf: 'flex-start' },
    discardText: { color: '#b00020', fontWeight: '600' },
    message: { color: colors.muted, marginTop: 20, textAlign: 'center' },
    empty: { color: colors.muted, marginTop: 24, textAlign: 'center', marginHorizontal: 24 },
  });
