import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Image,
  Modal,
  ScrollView,
  ActivityIndicator,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { getFacebookTranscript } from '../services/facebookReview';
import { getServerConfig } from '../services/serverConfig';
import { Alert } from '../services/alert';

export default function FacebookThreadModal({ visible, thread, title, onClose }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const scrollRef = useRef(null);

  useEffect(() => {
    let alive = true;
    if (!visible || !thread) {
      return () => {
        alive = false;
      };
    }

    const load = async () => {
      setLoading(true);
      setMessages([]);
      try {
        const config = await getServerConfig();
        if (alive) setBaseUrl(String(config?.url || '').replace(/\/+$/, ''));
      } catch {
        // Keep the previous base URL.
      }
      try {
        const data = await getFacebookTranscript(thread);
        if (alive) setMessages(data?.transcript || []);
      } catch {
        if (alive) Alert.alert('Could not load conversation', 'Try again.');
      } finally {
        if (alive) setLoading(false);
      }
    };
    load();
    return () => {
      alive = false;
    };
  }, [visible, thread]);

  const chronological = useMemo(() => [...messages].reverse(), [messages]);

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <Text style={styles.title} numberOfLines={2}>
            {title || 'Conversation'}
          </Text>
          {loading ? (
            <ActivityIndicator style={{ marginTop: 24 }} color={colors.primary} />
          ) : (
            <ScrollView
              style={styles.thread}
              ref={scrollRef}
              onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
            >
              {chronological.length === 0 ? (
                <Text style={styles.empty}>No messages in this thread.</Text>
              ) : (
                chronological.map((message, index) => {
                  const mine = String(message.s || '').toLowerCase().startsWith('samuel');
                  return (
                    <View
                      key={`${message.w}-${index}`}
                      style={[styles.messageRow, mine && styles.messageRowMine]}
                    >
                      <View
                        style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}
                      >
                        <Text style={[styles.meta, mine && styles.metaMine]}>
                          {message.s} · {message.w}
                        </Text>
                        <Text style={[styles.text, mine && styles.textMine]}>{message.t}</Text>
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
                              style={kind === 'sticker' ? styles.sticker : styles.photo}
                              resizeMode="contain"
                              source={{ uri }}
                            />
                          );
                        })}
                      </View>
                    </View>
                  );
                })
              )}
            </ScrollView>
          )}
          <TouchableOpacity style={styles.close} onPress={onClose}>
            <Text style={styles.closeText}>Close</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: colors.overlay,
      justifyContent: 'center',
      padding: 8,
    },
    sheet: {
      backgroundColor: colors.card,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      height: '94%',
      padding: 16,
    },
    title: {
      color: colors.text,
      fontWeight: '800',
      fontSize: 20,
      marginBottom: 10,
    },
    thread: { flex: 1, marginVertical: 8 },
    empty: { color: colors.muted, textAlign: 'center', marginTop: 24 },
    messageRow: { flexDirection: 'row', marginBottom: 10 },
    messageRowMine: { justifyContent: 'flex-end' },
    bubble: { maxWidth: '82%', borderRadius: 14, padding: 10 },
    bubbleMine: { backgroundColor: colors.primary, borderBottomRightRadius: 4 },
    bubbleTheirs: { backgroundColor: colors.inputBg, borderBottomLeftRadius: 4 },
    meta: { color: colors.muted, fontSize: 12, marginBottom: 3 },
    metaMine: { color: 'rgba(255,255,255,0.85)', textAlign: 'right' },
    text: { color: colors.text, fontSize: 16, lineHeight: 22 },
    textMine: { color: '#ffffff' },
    photo: {
      width: 200,
      height: 200,
      borderRadius: 10,
      marginTop: 8,
      backgroundColor: '#00000022',
    },
    sticker: { width: 110, height: 110, marginTop: 8 },
    close: { marginTop: 10, alignItems: 'center', paddingVertical: 10 },
    closeText: { color: colors.primary, fontWeight: '700', fontSize: 16 },
  });
