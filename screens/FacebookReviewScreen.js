import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Image,
  Animated,
  PanResponder,
  Dimensions,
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
  createFacebookPurchase,
  createFacebookSale,
  archiveFacebookThread,
} from '../services/facebookReview';
import { getServerConfig } from '../services/serverConfig';
import { Alert } from '../services/alert';
import { useTheme } from '../theme/ThemeProvider';
import DateField from '../components/DateField';

const FILTERS = [
  { key: 'strong', label: 'Strong', match: (c) => c.confidence === 'purchase' || c.confidence === 'likely' },
  {
    key: 'maybe',
    label: 'Maybe',
    match: (c) =>
      c.confidence === 'maybe' || c.confidence === 'unclassified' || c.confidence === 'weak',
  },
  { key: 'all', label: 'All', match: () => true },
  { key: 'sales', label: 'Sales', match: (c) => c.role === 'sale' },
  {
    key: 'shortlist',
    label: 'Shortlist',
    match: (c) => c.decision === 'keep' && !c.imported,
  },
  { key: 'completed', label: 'Completed', match: (c) => Boolean(c.imported) },
  { key: 'reviewed', label: 'Reviewed', match: (c) => Boolean(c.decision) },
];

const SCREEN_WIDTH = Dimensions.get('window').width;

function SwipeCard({ candidate, locked, onKeep, onSkip, renderBody }) {
  const position = useRef(new Animated.Value(0)).current;

  // A card that is already decided cannot be flipped, so it must never be
  // flung off-screen - otherwise the swipe view looks empty while the list
  // still has rows to show.
  const fling = (direction) => {
    if (locked) {
      Animated.spring(position, { toValue: 0, useNativeDriver: true }).start();
      return;
    }
    Animated.timing(position, {
      toValue: direction * SCREEN_WIDTH * 1.4,
      duration: 180,
      useNativeDriver: true,
    }).start(() => {
      if (direction > 0) onKeep();
      else onSkip();
    });
  };

  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) => !locked && Math.abs(gesture.dx) > 8,
        onPanResponderMove: (_, gesture) => position.setValue(gesture.dx),
        onPanResponderRelease: (_, gesture) => {
          if (gesture.dx > 110) fling(1);
          else if (gesture.dx < -110) fling(-1);
          else {
            Animated.spring(position, { toValue: 0, useNativeDriver: true }).start();
          }
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [position, locked]
  );

  const rotate = position.interpolate({
    inputRange: [-SCREEN_WIDTH, 0, SCREEN_WIDTH],
    outputRange: ['-12deg', '0deg', '12deg'],
  });
  const keepOpacity = position.interpolate({
    inputRange: [0, 110],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });
  const skipOpacity = position.interpolate({
    inputRange: [-110, 0],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });

  return (
    <Animated.View
      {...responder.panHandlers}
      style={{ flex: 1, transform: [{ translateX: position }, { rotate }] }}
    >
      {renderBody(candidate)}
      <Animated.Text style={[{ position: 'absolute', top: 18, right: 22, color: '#2e7d32', fontWeight: '800', fontSize: 22 }, { opacity: keepOpacity }]}>
        KEEP
      </Animated.Text>
      <Animated.Text style={[{ position: 'absolute', top: 18, left: 22, color: '#b00020', fontWeight: '800', fontSize: 22 }, { opacity: skipOpacity }]}>
        SKIP
      </Animated.Text>
    </Animated.View>
  );
}

export default function FacebookReviewScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [candidates, setCandidates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('strong');
  const [mode, setMode] = useState('list');
  const [cursor, setCursor] = useState(0);
  const [history, setHistory] = useState([]);
  const [prices, setPrices] = useState({});
  const [transcript, setTranscript] = useState(null);
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const transcriptRef = useRef(null);
  const [baseUrl, setBaseUrl] = useState('');
  const [purchaseForm, setPurchaseForm] = useState(null);
  const [saleForm, setSaleForm] = useState(null);
  const [inlineTranscripts, setInlineTranscripts] = useState({});
  const [inlineLoading, setInlineLoading] = useState(false);

  useEffect(() => {
    getServerConfig()
      .then((config) => setBaseUrl(String(config.url || '').replace(/\/+$/, '')))
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    try {
      const data = await listFacebookCandidates();
      setCandidates(data);
      setHistory([]);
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
    const includeDecided =
      filter === 'reviewed' || filter === 'shortlist' || filter === 'completed';
    return candidates
      .filter((candidate) => (includeDecided ? Boolean(candidate.decision) : !candidate.decision))
      .filter(entry.match)
      // All is the catch-everything view, so put the longest conversations
      // first - those are the ones with a real negotiation in them.
      .sort((a, b) =>
        filter === 'all'
          ? (b.messages || 0) - (a.messages || 0)
          : (b.score || 0) - (a.score || 0)
      );
  }, [candidates, filter]);

  // Swipe walks every row the filter shows, including already-decided ones,
  // so Shortlist and Reviewed work the same way as Strong.
  // Shortlist and Reviewed are for working through decisions, not triaging,
  // so they stay in list form no matter which mode was last used.
  const listOnly =
    filter === 'shortlist' || filter === 'completed' || filter === 'reviewed';
  const swipeCard = visible.length ? visible[cursor % visible.length] : null;
  const swipeIndex = visible.length ? (cursor % visible.length) + 1 : 0;

  useEffect(() => {
    setCursor(0);
  }, [filter]);

  // Swipe cards show the conversation inline, so fetch the transcript for the
  // card that is on screen (once per thread).
  const inlineThread = !listOnly && mode === 'swipe' && swipeCard ? swipeCard.thread : null;
  useEffect(() => {
    if (!inlineThread) return undefined;
    let cancelled = false;
    setInlineLoading(true);
    getFacebookTranscript(inlineThread)
      .then((data) => {
        if (cancelled) return;
        setInlineTranscripts((current) => ({
          ...current,
          [inlineThread]: data?.transcript || [],
        }));
      })
      .catch(() => {
        if (!cancelled) setInlineTranscripts((current) => ({ ...current, [inlineThread]: [] }));
      })
      .finally(() => {
        if (!cancelled) setInlineLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inlineThread]);

  const counts = useMemo(() => {
    const pending = candidates.filter((c) => !c.decision);
    return {
      pending: pending.length,
      kept: candidates.filter((c) => c.decision === 'keep' && !c.imported).length,
      imported: candidates.filter((c) => c.imported).length,
    };
  }, [candidates]);

  const decide = async (candidate, decision, { record = true } = {}) => {
    // Optimistic: update the row immediately, then persist in the background.
    const previous = candidate.decision || null;
    setCandidates((current) =>
      current.map((entry) =>
        entry.thread === candidate.thread ? { ...entry, decision } : entry
      )
    );
    if (record) {
      setHistory((current) =>
        [
          ...current,
          {
            thread: candidate.thread,
            item: candidate.item || 'listing',
            previous,
            label: decision === 'keep' ? 'Keep' : 'Skip',
          },
        ].slice(-20)
      );
    }
    try {
      await decideFacebookCandidate({
        thread: candidate.thread,
        decision,
        price: prices[candidate.thread] ?? candidate.asking ?? candidate.price ?? '',
        address: candidate.address || '',
      });
    } catch (error) {
      setCandidates((current) =>
        current.map((entry) =>
          entry.thread === candidate.thread ? { ...entry, decision: previous } : entry
        )
      );
      if (record) setHistory((current) => current.slice(0, -1));
      Alert.alert('Could not save', error.message || 'Try again.');
    }
  };

  const undoLast = () => {
    const last = history[history.length - 1];
    if (!last) return;
    setHistory((current) => current.slice(0, -1));
    const candidate = candidates.find((entry) => entry.thread === last.thread) || {
      thread: last.thread,
      item: last.item,
    };
    decide(candidate, last.previous || 'clear', { record: false });
  };

  const renderMessages = (messages, thread, compact = false) => (
    <>
      {[...(messages || [])].reverse().map((message, index) => {
        const mine = String(message.s || '').toLowerCase().startsWith('samuel');
        return (
          <View
            key={`${message.w}-${index}`}
            style={[styles.messageRow, mine && styles.messageRowMine]}
          >
            <View
              style={[
                styles.bubble,
                mine ? styles.bubbleMine : styles.bubbleTheirs,
                compact && styles.bubbleCompact,
              ]}
            >
              <Text
                style={[
                  styles.messageMeta,
                  mine && styles.messageMetaMine,
                  compact && styles.messageTextCompact,
                ]}
              >
                {message.s} · {message.w}
              </Text>
              <Text
                style={[
                  styles.messageText,
                  mine && styles.messageTextMine,
                  compact && styles.messageTextCompact,
                ]}
              >
                {message.t}
              </Text>
              {(message.img || []).map((image, imageIndex) => {
                const kind = typeof image === 'string' ? 'photo' : image.k || 'photo';
                const file = typeof image === 'string' ? image : image.f;
                const uri =
                  kind === 'remote'
                    ? file
                    : `${baseUrl}/api/inventory/facebook/photo/${encodeURIComponent(
                        thread || ''
                      )}/${encodeURIComponent(file)}`;
                return (
                  <Image
                    key={`${file}-${imageIndex}`}
                    style={
                      kind === 'sticker'
                        ? [styles.messageSticker, compact && styles.messageStickerCompact]
                        : [styles.messageImage, compact && styles.messageImageCompact]
                    }
                    resizeMode="contain"
                    source={{ uri }}
                  />
                );
              })}
            </View>
          </View>
        );
      })}
    </>
  );

  const openTranscript = async (candidate) => {
    setTranscript({ ...candidate, messages: [] });
    setTranscriptLoading(true);
    try {
      const data = await getFacebookTranscript(candidate.thread);
      setTranscript({ ...candidate, messages: data?.transcript || [] });
    } catch (error) {
      Alert.alert('Could not load conversation', error.message || 'Try again.');
      setTranscript(null);
    } finally {
      setTranscriptLoading(false);
    }
  };

  const openPurchaseForm = (candidate) => {
    setPurchaseForm({
      thread: candidate.thread,
      name: candidate.item || 'Facebook purchase',
      amount: String(prices[candidate.thread] ?? candidate.asking ?? candidate.price ?? ''),
      date: candidate.date || '',
      quantity: '',
      shipped: false,
      shippingCost: '',
      trackingNumber: '',
    });
  };

  const submitPurchase = async () => {
    if (!purchaseForm) return;
    const amount = Number(purchaseForm.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert('Price needed', 'Enter what you paid.');
      return;
    }
    const shippingCost =
      purchaseForm.shipped && purchaseForm.shippingCost.trim()
        ? Number(purchaseForm.shippingCost)
        : null;
    if (shippingCost !== null && (!Number.isFinite(shippingCost) || shippingCost < 0)) {
      Alert.alert('Invalid shipping', 'Enter what you paid for shipping as a number.');
      return;
    }
    try {
      const result = await createFacebookPurchase({
        thread: purchaseForm.thread,
        name: purchaseForm.name,
        amount,
        date: purchaseForm.date,
        quantity: purchaseForm.quantity ? Number(purchaseForm.quantity) : undefined,
        shipped: purchaseForm.shipped ? 1 : 0,
        shippingCost,
        trackingNumber: purchaseForm.shipped
          ? purchaseForm.trackingNumber.trim() || null
          : null,
        address: candidates.find((entry) => entry.thread === purchaseForm.thread)?.address,
      });
      setCandidates((current) =>
        current.map((entry) =>
          entry.thread === purchaseForm.thread
            ? { ...entry, created: result?.created || 1, decision: 'keep' }
            : entry
        )
      );
      setPurchaseForm(null);
      Alert.alert('Purchase created', `Saved as purchase #${result?.created || 1} from this thread.`);
    } catch (error) {
      Alert.alert('Could not create', error.message || 'Try again.');
    }
  };

  const openSaleForm = (candidate) => {
    setSaleForm({
      thread: candidate.thread,
      name: candidate.item || 'Facebook sale',
      amount: String(prices[candidate.thread] ?? candidate.asking ?? candidate.price ?? ''),
      date: candidate.date || '',
      quantity: '',
      shippingCost: '',
    });
  };

  const submitSale = async () => {
    if (!saleForm) return;
    const amount = Number(saleForm.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert('Price needed', 'Enter what you sold it for.');
      return;
    }
    const shippingRaw = saleForm.shippingCost.trim();
    const shippingCost = shippingRaw ? Number(shippingRaw) : null;
    if (shippingCost !== null && (!Number.isFinite(shippingCost) || shippingCost < 0)) {
      Alert.alert('Invalid shipping', 'Enter what you paid to ship as a number.');
      return;
    }
    try {
      const result = await createFacebookSale({
        thread: saleForm.thread,
        name: saleForm.name,
        amount,
        date: saleForm.date,
        quantity: saleForm.quantity ? Number(saleForm.quantity) : undefined,
        shippingCost,
      });
      setCandidates((current) =>
        current.map((entry) =>
          entry.thread === saleForm.thread
            ? { ...entry, created: result?.created || 1, decision: 'keep' }
            : entry
        )
      );
      setSaleForm(null);
      Alert.alert('Sale recorded', 'Saved in Reports as a Facebook sale.');
    } catch (error) {
      Alert.alert('Could not record sale', error.message || 'Try again.');
    }
  };

  const archiveThread = async (candidate, completed = true) => {
    try {
      await archiveFacebookThread(candidate.thread, completed);
      setCandidates((current) =>
        current.map((entry) =>
          entry.thread === candidate.thread ? { ...entry, imported: completed } : entry
        )
      );
    } catch (error) {
      Alert.alert('Could not update', error.message || 'Try again.');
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
        <View style={styles.cardTop}>
          {item.photo ? (
            <Image
              style={styles.cardThumb}
              source={{
                uri: `${baseUrl}/api/inventory/facebook/photo/${encodeURIComponent(
                  item.thread
                )}/${encodeURIComponent(item.photo)}`,
              }}
            />
          ) : (
            <View style={[styles.cardThumb, styles.cardThumbEmpty]} />
          )}
          <View style={styles.cardBody}>
        <View style={styles.metaRow}>
          <Text style={styles.who}>{item.counterparty || 'Unknown'}</Text>
          <Text style={styles.when}>{item.date || ''}</Text>
        </View>
        <Text style={styles.itemName} numberOfLines={2}>
          {item.item || 'Untitled listing'}
        </Text>
        <Text style={styles.why}>
          {item.confidence} · {item.messages || 0} msgs{ item.created ? ` · ${item.created} purchase(s) made` : ''}
          {item.asking ? ` · listed $${item.asking}` : item.price ? ' · price in chat' : ' · no price'}
        </Text>

        <TouchableOpacity onPress={() => openTranscript(item)}>
          <Text style={styles.link}>Open conversation</Text>
        </TouchableOpacity>

          </View>
        </View>

        <View style={styles.priceRow}>
          <Text style={styles.priceLabel}>Price</Text>
          <TextInput
            style={styles.priceInput}
            value={String(prices[item.thread] ?? item.asking ?? item.price ?? '')}
            onChangeText={(text) => setPrices((current) => ({ ...current, [item.thread]: text }))}
            keyboardType="decimal-pad"
            placeholder="0.00"
            placeholderTextColor={colors.muted}
          />
        </View>

        {filter === 'shortlist' ? (
          <>
            <View style={styles.actions}>
              <TouchableOpacity
                style={[styles.action, styles.keep]}
                onPress={() => openPurchaseForm(item)}
              >
                <Text style={styles.keepText}>Create purchase</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.action, styles.saleButton]}
                onPress={() => openSaleForm(item)}
              >
                <Text style={styles.keepText}>Create sale</Text>
              </TouchableOpacity>
            </View>
            <View style={[styles.actions, styles.secondaryActions]}>
              <TouchableOpacity
                style={[styles.action, styles.skip]}
                onPress={() => archiveThread(item)}
              >
                <Text style={styles.skipText}>Done</Text>
              </TouchableOpacity>
            </View>
          </>
        ) : (
          <View style={styles.actions}>
            {filter === 'completed' ? (
              <TouchableOpacity
                style={[styles.action, styles.undo]}
                onPress={() => archiveThread(item, false)}
              >
                <Text style={styles.undoText}>Reopen</Text>
              </TouchableOpacity>
            ) : reviewed ? (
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
        )}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.status}>
          {counts.pending} to review · {counts.kept} shortlisted · {counts.imported} completed
        </Text>
        {listOnly ? null : (
        <View style={styles.modeRow}>
          {['list', 'swipe'].map((option) => (
            <TouchableOpacity
              key={option}
              style={[styles.modeButton, mode === option && styles.modeActive]}
              onPress={() => setMode(option)}
            >
              <Text style={[styles.modeText, mode === option && styles.modeTextActive]}>
                {option === 'list' ? 'List' : 'Swipe'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        )}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
          {FILTERS.map((option) => (
            <TouchableOpacity
              key={option.key}
              style={[styles.chip, filter === option.key && styles.chipActive]}
              onPress={() => setFilter(option.key)}
            >
              <Text style={[styles.chipText, filter === option.key && styles.chipTextActive]}>
                {option.label}
                {option.key === 'shortlist'
                  ? ` (${counts.kept})`
                  : option.key === 'completed'
                    ? ` (${counts.imported})`
                    : ''}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {loading ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />
      ) : mode === 'swipe' && !listOnly ? (
        <View style={styles.swipeWrap}>
          {!swipeCard ? (
            <Text style={styles.empty}>Nothing left in this filter.</Text>
          ) : (
            <>
              <View style={styles.swipeTopRow}>
                {history.length > 0 ? (
                  <TouchableOpacity style={styles.undoChip} onPress={undoLast}>
                    <Text style={styles.undoChipText} numberOfLines={1}>
                      Undo {history[history.length - 1].label}
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <View />
                )}
                <Text style={styles.swipeCounter}>
                  {swipeIndex} of {visible.length}
                  {swipeCard.decision ? ` \u00b7 ${swipeCard.decision}` : ''}
                </Text>
              </View>
              <SwipeCard
                key={swipeCard.thread}
                candidate={swipeCard}
                locked={Boolean(swipeCard.decision)}
                onKeep={() => decide(swipeCard, 'keep')}
                onSkip={() => decide(swipeCard, 'skip')}
                renderBody={(candidate) => (
                  <View style={styles.swipeCard}>
                    {candidate.photo ? (
                      <Image
                        style={styles.swipeImage}
                        source={{
                          uri: `${baseUrl}/api/inventory/facebook/photo/${encodeURIComponent(
                            candidate.thread
                          )}/${encodeURIComponent(candidate.photo)}`,
                        }}
                      />
                    ) : (
                      <View style={[styles.swipeImage, styles.cardThumbEmpty]} />
                    )}
                    <Text style={styles.swipeTitle} numberOfLines={2}>
                      {candidate.item || 'Untitled listing'}
                    </Text>
                    <Text style={styles.why}>
                      {candidate.counterparty} · {candidate.date} · {candidate.confidence} ·{' '}
                      {candidate.messages || 0} msgs
                      {candidate.asking ? ` · asked $${candidate.asking}` : ''}
                    </Text>
                    <View style={styles.priceRow}>
                      <Text style={styles.priceLabel}>Price</Text>
                      <TextInput
                        style={styles.priceInput}
                        value={String(prices[candidate.thread] ?? candidate.asking ?? candidate.price ?? '')}
                        onChangeText={(text) =>
                          setPrices((current) => ({ ...current, [candidate.thread]: text }))
                        }
                        keyboardType="decimal-pad"
                        placeholder="0.00"
                        placeholderTextColor={colors.muted}
                      />
                    </View>
                    <View style={styles.inlineThread}>
                      <ScrollView
                        nestedScrollEnabled
                        style={styles.inlineScroll}
                        contentContainerStyle={styles.inlineContent}
                      >
                        {(inlineTranscripts[candidate.thread] || []).length === 0 &&
                        inlineLoading ? (
                          <ActivityIndicator color={colors.primary} />
                        ) : (inlineTranscripts[candidate.thread] || []).length === 0 ? (
                          <Text style={styles.empty}>No messages in this thread.</Text>
                        ) : (
                          renderMessages(
                            (inlineTranscripts[candidate.thread] || []).slice(-40),
                            candidate.thread,
                            true
                          )
                        )}
                      </ScrollView>
                    </View>
                  </View>
                )}
              />
              <View style={styles.swipeActions}>
                {swipeCard.decision ? (
                  <>
                    <TouchableOpacity
                      style={[styles.action, styles.skip]}
                      onPress={() => decide(swipeCard, 'clear')}
                    >
                      <Text style={styles.skipText}>Undo</Text>
                    </TouchableOpacity>
                    {swipeCard.decision === 'keep' && !swipeCard.imported ? (
                      <TouchableOpacity
                        style={[styles.action, styles.keep]}
                        onPress={() => openPurchaseForm(swipeCard)}
                      >
                        <Text style={styles.keepText}>Create purchase</Text>
                      </TouchableOpacity>
                    ) : null}
                    <TouchableOpacity
                      style={[styles.action, styles.undo]}
                      onPress={() => setCursor((value) => value + 1)}
                    >
                      <Text style={styles.undoText}>Next</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <>
                    <TouchableOpacity
                      style={[styles.action, styles.skip]}
                      onPress={() => decide(swipeCard, 'skip')}
                    >
                      <Text style={styles.skipText}>Skip</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.action, styles.keep]}
                      onPress={() => decide(swipeCard, 'keep')}
                    >
                      <Text style={styles.keepText}>Keep</Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>
            </>
          )}
        </View>
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(item) => item.thread}
          renderItem={renderItem}
          contentContainerStyle={{ padding: 16, paddingBottom: 100 }}
          ListEmptyComponent={<Text style={styles.empty}>Nothing here.</Text>}
        />
      )}

      {!listOnly && mode === 'list' && history.length > 0 ? (
        <View style={[styles.undoBar, { paddingBottom: insets.bottom + 8 }]}>
          <TouchableOpacity style={styles.undoButton} onPress={undoLast}>
            <Text style={styles.undoButtonText} numberOfLines={1}>
              Undo {history[history.length - 1].label} · {history[history.length - 1].item}
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}


      <Modal
        visible={purchaseForm !== null}
        animationType="slide"
        transparent
        onRequestClose={() => setPurchaseForm(null)}
      >
        <View style={styles.modalBg}>
          <View style={styles.purchaseModal}>
            <Text style={styles.modalTitle}>Create purchase</Text>
            <Text style={styles.fieldLabel}>What you bought</Text>
            <TextInput
              style={styles.formInput}
              value={purchaseForm?.name || ''}
              onChangeText={(text) => setPurchaseForm((f) => ({ ...f, name: text }))}
            />
            <Text style={styles.fieldLabel}>Amount</Text>
            <TextInput
              style={styles.formInput}
              value={purchaseForm?.amount || ''}
              onChangeText={(text) => setPurchaseForm((f) => ({ ...f, amount: text }))}
              keyboardType="decimal-pad"
              placeholder="0.00"
              placeholderTextColor={colors.muted}
            />
            <Text style={styles.fieldLabel}>Number of items (optional)</Text>
            <TextInput
              style={styles.formInput}
              value={purchaseForm?.quantity || ''}
              onChangeText={(text) => setPurchaseForm((f) => ({ ...f, quantity: text }))}
              keyboardType="numeric"
              placeholder="e.g. 10"
              placeholderTextColor={colors.muted}
            />
            <TouchableOpacity
              style={styles.shipRow}
              activeOpacity={0.7}
              onPress={() => setPurchaseForm((f) => ({ ...f, shipped: !f.shipped }))}
            >
              <View style={[styles.checkbox, purchaseForm?.shipped && styles.checkboxOn]}>
                {purchaseForm?.shipped ? <Text style={styles.checkMark}>✓</Text> : null}
              </View>
              <Text style={styles.shipLabel}>Getting shipped to me</Text>
            </TouchableOpacity>
            {purchaseForm?.shipped ? (
              <>
                <Text style={styles.fieldLabel}>Shipping paid (optional, part of the amount)</Text>
                <TextInput
                  style={styles.formInput}
                  value={purchaseForm?.shippingCost || ''}
                  onChangeText={(text) => setPurchaseForm((f) => ({ ...f, shippingCost: text }))}
                  keyboardType="numeric"
                  placeholder="e.g. 12"
                  placeholderTextColor={colors.muted}
                />
                <Text style={styles.fieldLabel}>Tracking number (optional)</Text>
                <TextInput
                  style={styles.formInput}
                  value={purchaseForm?.trackingNumber || ''}
                  onChangeText={(text) => setPurchaseForm((f) => ({ ...f, trackingNumber: text }))}
                  autoCapitalize="characters"
                  placeholder="e.g. 9400100000000000000000"
                  placeholderTextColor={colors.muted}
                />
              </>
            ) : null}
            <Text style={styles.fieldLabel}>Date</Text>
            <DateField
              style={styles.formInput}
              textStyle={{ color: colors.text }}
              value={purchaseForm?.date || ''}
              onChange={(text) => setPurchaseForm((f) => ({ ...f, date: text }))}
              placeholder="Select date"
            />
            <View style={styles.actions}>
              <TouchableOpacity style={[styles.action, styles.keep]} onPress={submitPurchase}>
                <Text style={styles.keepText}>Save purchase</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.action, styles.skip]}
                onPress={() => setPurchaseForm(null)}
              >
                <Text style={styles.skipText}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={saleForm !== null}
        animationType="slide"
        transparent
        onRequestClose={() => setSaleForm(null)}
      >
        <View style={styles.modalBg}>
          <View style={styles.purchaseModal}>
            <Text style={styles.modalTitle}>Record sale</Text>
            <Text style={styles.fieldLabel}>What you sold</Text>
            <TextInput
              style={styles.formInput}
              value={saleForm?.name || ''}
              onChangeText={(text) => setSaleForm((f) => ({ ...f, name: text }))}
            />
            <Text style={styles.fieldLabel}>Sold for</Text>
            <TextInput
              style={styles.formInput}
              value={saleForm?.amount || ''}
              onChangeText={(text) => setSaleForm((f) => ({ ...f, amount: text }))}
              keyboardType="decimal-pad"
              placeholder="0.00"
              placeholderTextColor={colors.muted}
            />
            <Text style={styles.fieldLabel}>Shipping cost (optional)</Text>
            <TextInput
              style={styles.formInput}
              value={saleForm?.shippingCost || ''}
              onChangeText={(text) => setSaleForm((f) => ({ ...f, shippingCost: text }))}
              keyboardType="decimal-pad"
              placeholder="What you paid to ship, e.g. 8.50"
              placeholderTextColor={colors.muted}
            />
            <Text style={styles.fieldLabel}>Number sold (optional)</Text>
            <TextInput
              style={styles.formInput}
              value={saleForm?.quantity || ''}
              onChangeText={(text) => setSaleForm((f) => ({ ...f, quantity: text }))}
              keyboardType="numeric"
              placeholder="e.g. 1"
              placeholderTextColor={colors.muted}
            />
            <Text style={styles.fieldLabel}>Date</Text>
            <DateField
              style={styles.formInput}
              textStyle={{ color: colors.text }}
              value={saleForm?.date || ''}
              onChange={(text) => setSaleForm((f) => ({ ...f, date: text }))}
              placeholder="Select date"
            />
            <View style={styles.actions}>
              <TouchableOpacity style={[styles.action, styles.saleButton]} onPress={submitSale}>
                <Text style={styles.keepText}>Save sale</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.action, styles.skip]}
                onPress={() => setSaleForm(null)}
              >
                <Text style={styles.skipText}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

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
                {renderMessages(transcript?.messages || [], transcript?.thread)}
              </ScrollView>
            )}

            <View style={styles.actions}>
              {transcript?.decision ? (
                <TouchableOpacity
                  style={[styles.action, styles.undo]}
                  onPress={async () => {
                    await decide(transcript, 'clear');
                    setTranscript(null);
                  }}
                >
                  <Text style={styles.undoText}>Undo ({transcript.decision})</Text>
                </TouchableOpacity>
              ) : (
                <>
                  <TouchableOpacity
                    style={[styles.action, styles.keep]}
                    onPress={async () => {
                      await decide(transcript, 'keep');
                      setTranscript(null);
                    }}
                  >
                    <Text style={styles.keepText}>Keep</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.action, styles.skip]}
                    onPress={async () => {
                      await decide(transcript, 'skip');
                      setTranscript(null);
                    }}
                  >
                    <Text style={styles.skipText}>Skip</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>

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
    modeRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
    modeButton: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
    },
    modeActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    modeText: { color: colors.text, fontWeight: '700', fontSize: 12 },
    modeTextActive: { color: '#fff' },
    swipeWrap: { flex: 1, padding: 16 },
    swipeCard: {
      flex: 1,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 16,
      padding: 14,
    },
    inlineThread: { flex: 1, marginTop: 6 },
    inlineScroll: { flex: 1 },
    inlineContent: { paddingBottom: 6 },
    swipeImage: { width: '100%', height: 130, borderRadius: 12, marginBottom: 8, backgroundColor: '#00000011' },
    swipeTitle: { color: colors.text, fontWeight: '800', fontSize: 20, marginBottom: 6 },
    snippetText: { color: colors.muted, fontSize: 13, marginBottom: 10 },
    swipeActions: { flexDirection: 'row', gap: 12, marginTop: 16 },
    swipeCounter: {
      color: colors.muted,
      fontSize: 12,
      fontWeight: '700',
    },
    swipeTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 8,
      minHeight: 30,
    },
    undoChip: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      paddingVertical: 5,
      paddingHorizontal: 10,
      maxWidth: '55%',
    },
    undoChipText: { color: colors.text, fontWeight: '700', fontSize: 12 },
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
    cardTop: { flexDirection: 'row', gap: 12, marginBottom: 8 },
    cardThumb: { width: 64, height: 64, borderRadius: 8, backgroundColor: '#00000011' },
    cardThumbEmpty: { backgroundColor: '#00000008' },
    cardBody: { flex: 1 },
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
    secondaryActions: { marginTop: 8 },
    saleButton: { backgroundColor: '#2e7d32' },
    action: { flex: 1, paddingVertical: 12, borderRadius: 8, alignItems: 'center' },
    keep: { backgroundColor: colors.primary },
    keepText: { color: '#fff', fontWeight: '800' },
    skip: { borderWidth: 1, borderColor: colors.border },
    skipText: { color: '#b00020', fontWeight: '700' },
    undo: { borderWidth: 1, borderColor: colors.border },
    undoText: { color: colors.text, fontWeight: '700' },
    undoBar: {
      borderTopWidth: 1,
      borderTopColor: colors.border,
      backgroundColor: colors.card,
      paddingHorizontal: 16,
      paddingTop: 10,
    },
    undoButton: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      paddingVertical: 14,
      paddingHorizontal: 14,
      alignItems: 'center',
    },
    undoButtonText: { color: colors.text, fontWeight: '700', fontSize: 14 },
    empty: { color: colors.muted, textAlign: 'center', marginTop: 30, marginBottom: 16 },
    emptyWrap: { alignItems: 'center' },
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
    modalBg: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: 8 },
    modal: {
      backgroundColor: colors.card,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      height: '94%',
      padding: 16,
    },
    modalTitle: { color: colors.text, fontWeight: '800', fontSize: 20, marginBottom: 10 },
    transcript: { flex: 1, marginVertical: 8 },
    messageRow: { flexDirection: 'row', marginBottom: 10 },
    messageRowMine: { justifyContent: 'flex-end' },
    bubble: { maxWidth: '82%', borderRadius: 14, padding: 10 },
    bubbleMine: { backgroundColor: colors.primary, borderBottomRightRadius: 4 },
    bubbleTheirs: { backgroundColor: colors.inputBg, borderBottomLeftRadius: 4 },
    messageMeta: { color: colors.muted, fontSize: 12, marginBottom: 3 },
    messageMetaMine: { color: 'rgba(255,255,255,0.85)', textAlign: 'right' },
    messageText: { color: colors.text, fontSize: 16, lineHeight: 22 },
    messageTextMine: { color: '#ffffff' },
    messageImage: {
      width: 200,
      height: 200,
      borderRadius: 10,
      marginTop: 8,
      backgroundColor: '#00000022',
    },
    messageSticker: { width: 110, height: 110, marginTop: 8 },
    bubbleCompact: { padding: 8, maxWidth: '90%' },
    messageTextCompact: { fontSize: 13, lineHeight: 18 },
    messageImageCompact: { width: 130, height: 130 },
    messageStickerCompact: { width: 80, height: 80 },
    purchaseModal: {
      backgroundColor: colors.card,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 16,
      margin: 12,
    },
    fieldLabel: { color: colors.muted, fontSize: 12, marginBottom: 4 },
    shipRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
    checkbox: {
      width: 24,
      height: 24,
      borderRadius: 6,
      borderWidth: 2,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    checkboxOn: { borderColor: colors.primary, backgroundColor: colors.primary },
    checkMark: { color: colors.primaryText, fontWeight: '800', fontSize: 14 },
    shipLabel: { color: colors.text, fontWeight: '700', fontSize: 15 },
    formInput: {
      backgroundColor: colors.inputBg,
      borderWidth: 1,
      borderColor: colors.border,
      color: colors.text,
      padding: 10,
      borderRadius: 8,
      marginBottom: 10,
    },
    close: { marginTop: 10, alignItems: 'center', paddingVertical: 10 },
    closeText: { color: colors.primary, fontWeight: '700' },
  });
