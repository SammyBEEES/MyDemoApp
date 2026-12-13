import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Modal,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  listFacebookCandidates,
  getFacebookTranscript,
  decideFacebookCandidate,
  importFacebookKept,
} from '../services/facebookReview';
import { Alert } from '../services/alert';
import { useTheme } from '../theme/ThemeProvider';

const FILTERS = [
  { key: 'strong', label: 'Strong', match: (c) => c.confidence === 'purchase' || c.confidence === 'likely' },
  { key: 'maybe', label: 'Maybe', match: (c) => c.confidence === 'maybe' || c.confidence === 'unclassified' },
  { key: 'all', label: 'All', match: () => true },
  { key: 'sales', label: 'Sales', match: (c) => c.role === 'sale' },
  { key: 'reviewed', label: 'Reviewed', match: (c) => Boolean(c.decision) },
];

export default function FacebookReviewScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [candidates, setCandidates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('strong');
  const [prices, setPrices] = useState({});
  const [transcript, setTranscript] = useState(null);
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const transcriptRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const data = await listFacebookCandidates();
      setCandidates(data);
    } catch (error) {
      Alert.alert('Could not load', error.message || 'Try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const visible = useMemo(() => {
    const entry = FILTERS.find((option) => option.key === filter) || FILTERS[0];
    return candidates
      .filter((candidate) => (filter === 'reviewed' ? Boolean(candidate.decision) : !candidate.decision))
      .filter(entry.match)
      .sort((a, b) => (b.score || 0) - (a.score || 0));
  }, [candidates, filter]);

  const counts = useMemo(() => {
    const pending = candidates.filter((c) => !c.decision);
    return {
      pending: pending.length,
      kept: candidates.filter((c) => c.decision === 'keep' && !c.imported).length,
    };
  }, [candidates]);

  const decide = async (candidate, decision) => {
    try {
      await decideFacebookCandidate({
        thread: candidate.thread,
        decision,
        price: prices[candidate.thread] ?? candidate.price ?? '',
        address: candidate.address || '',
      });
      setCandidates((current) =>
        current.map((entry) =>
          entry.thread === candidate.thread ? { ...entry, decision } : entry
        )
      );
    } catch (error) {
      Alert.alert('Could not save', error.message || 'Try again.');
    }
  };

  const openTranscript = async (candidate) => {
    setTranscript({ thread: candidate.thread, item: candidate.item, messages: [] });
    setTranscriptLoading(true);
    try {
      const data = await getFacebookTranscript(candidate.thread);
      setTranscript({
        thread: candidate.thread,
        item: candidate.item,
        messages: data?.transcript || [],
      });
    } catch (error) {
      Alert.alert('Could not load conversation', error.message || 'Try again.');
      setTranscript(null);
    } finally {
      setTranscriptLoading(false);
    }
  };

  const runImport = async () => {
    if (importing) return;
    setImporting(true);
    try {
      const result = await importFacebookKept();
      Alert.alert('Imported', `${result?.created || 0} item(s) added.`);
      await load();
    } catch (error) {
      Alert.alert('Import failed', error.message || 'Try again.');
    } finally {
      setImporting(false);
    }
  };

  const renderItem = ({ item }) => {
    const reviewed = Boolean(item.decision);
    return (
      <View style={styles.card}>
        <View style={styles.metaRow}>
          <Text style={styles.who}>{item.counterparty || 'Unknown'}</Text>
          <Text style={styles.when}>{item.date || ''}</Text>
        </View>
        <Text style={styles.itemName} numberOfLines={2}>
          {item.item || 'Untitled listing'}
        </Text>
        <Text style={styles.why}>
          {item.confidence} · {item.messages || 0} msgs
          {item.price ? ' · price found' : ' · no price'}
        </Text>

        <TouchableOpacity onPress={() => openTranscript(item)}>
          <Text style={styles.link}>Open conversation</Text>
        </TouchableOpacity>

        <View style={styles.priceRow}>
          <Text style={styles.priceLabel}>Price</Text>
          <TextInput
            style={styles.priceInput}
            value={String(prices[item.thread] ?? item.price ?? '')}
            onChangeText={(text) => setPrices((current) => ({ ...current, [item.thread]: text }))}
            keyboardType="decimal-pad"
            placeholder="0.00"
            placeholderTextColor={colors.muted}
          />
        </View>

        <View style={styles.actions}>
          {reviewed ? (
            <TouchableOpacity
              style={[styles.action, styles.undo]}
              onPress={() => decide(item, 'clear')}
            >
              <Text style={styles.undoText}>Undo ({item.decision})</Text>
            </TouchableOpacity>
          ) : (
            <>
              <TouchableOpacity
                style={[styles.action, styles.keep]}
                onPress={() => decide(item, 'keep')}
              >
                <Text style={styles.keepText}>Keep</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.action, styles.skip]}
                onPress={() => decide(item, 'skip')}
              >
                <Text style={styles.skipText}>Skip</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.status}>
          {counts.pending} to review · {counts.kept} kept
        </Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
          {FILTERS.map((option) => (
            <TouchableOpacity
              key={option.key}
              style={[styles.chip, filter === option.key && styles.chipActive]}
              onPress={() => setFilter(option.key)}
            >
              <Text style={[styles.chipText, filter === option.key && styles.chipTextActive]}>
                {option.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {loading ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(item) => item.thread}
          renderItem={renderItem}
          contentContainerStyle={{ padding: 16, paddingBottom: 100 }}
          ListEmptyComponent={<Text style={styles.empty}>Nothing here.</Text>}
        />
      )}

      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 10 }]}>
        <TouchableOpacity
          style={[styles.importButton, (!counts.kept || importing) && styles.importDisabled]}
          onPress={runImport}
          disabled={!counts.kept || importing}
        >
          <Text style={styles.importText}>
            {importing ? 'Importing…' : `Import ${counts.kept} kept item(s)`}
          </Text>
        </TouchableOpacity>
      </View>

      <Modal
        visible={transcript !== null}
        animationType="slide"
        transparent
        onRequestClose={() => setTranscript(null)}
      >
        <View style={styles.modalBg}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle} numberOfLines={2}>
              {transcript?.item || 'Conversation'}
            </Text>
            {transcriptLoading ? (
              <ActivityIndicator color={colors.primary} />
            ) : (
              <ScrollView
                style={styles.transcript}
                ref={transcriptRef}
                onContentSizeChange={() =>
                  transcriptRef.current?.scrollToEnd({ animated: false })
                }
              >
                {[...(transcript?.messages || [])].reverse().map((message, index) => (
                  <View key={`${message.w}-${index}`} style={styles.message}>
                    <Text style={styles.messageMeta}>
                      {message.s} · {message.w}
                    </Text>
                    <Text style={styles.messageText}>{message.t}</Text>
                  </View>
                ))}
              </ScrollView>
            )}
            <TouchableOpacity style={styles.close} onPress={() => setTranscript(null)}>
              <Text style={styles.closeText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: { paddingHorizontal: 16, paddingTop: 12 },
    status: { color: colors.muted, fontSize: 13, marginBottom: 10 },
    filters: { gap: 8, paddingBottom: 10 },
    chip: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
    },
    chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    chipText: { color: colors.text, fontWeight: '600', fontSize: 12 },
    chipTextActive: { color: '#fff' },
    card: {
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      padding: 14,
      marginBottom: 12,
    },
    metaRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
    who: { color: colors.muted, fontWeight: '700' },
    when: { color: colors.muted, fontSize: 12 },
    itemName: { color: colors.text, fontWeight: '700', fontSize: 15, marginBottom: 4 },
    why: { color: colors.muted, fontSize: 12, marginBottom: 8 },
    link: { color: colors.primary, fontWeight: '700', marginBottom: 8 },
    priceRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
    priceLabel: { color: colors.muted, fontSize: 12 },
    priceInput: {
      flex: 1,
      backgroundColor: colors.inputBg,
      borderWidth: 1,
      borderColor: colors.border,
      color: colors.text,
      padding: 8,
      borderRadius: 8,
    },
    actions: { flexDirection: 'row', gap: 10 },
    action: { flex: 1, paddingVertical: 12, borderRadius: 8, alignItems: 'center' },
    keep: { backgroundColor: colors.primary },
    keepText: { color: '#fff', fontWeight: '800' },
    skip: { borderWidth: 1, borderColor: colors.border },
    skipText: { color: '#b00020', fontWeight: '700' },
    undo: { borderWidth: 1, borderColor: colors.border },
    undoText: { color: colors.text, fontWeight: '700' },
    empty: { color: colors.muted, textAlign: 'center', marginTop: 30 },
    bottomBar: {
      paddingHorizontal: 16,
      paddingTop: 10,
      backgroundColor: colors.background,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    importButton: { backgroundColor: '#2e7d32', borderRadius: 12, paddingVertical: 18, alignItems: 'center' },
    importDisabled: { backgroundColor: '#bbb' },
    importText: { color: '#fff', fontWeight: '800', fontSize: 16 },
    modalBg: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: 16 },
    modal: {
      backgroundColor: colors.card,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      maxHeight: '85%',
      padding: 16,
    },
    modalTitle: { color: colors.text, fontWeight: '700', fontSize: 16, marginBottom: 10 },
    transcript: { maxHeight: 420 },
    message: { marginBottom: 10 },
    messageMeta: { color: colors.muted, fontSize: 11, marginBottom: 2 },
    messageText: { color: colors.text, fontSize: 13 },
    close: { marginTop: 10, alignItems: 'center', paddingVertical: 10 },
    closeText: { color: colors.primary, fontWeight: '700' },
  });
