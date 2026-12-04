import React, { useMemo, useState } from 'react';
import { View, Text, TextInput, Button, ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useServer } from '../contexts/ServerContext';
import { testServerConnection } from '../services/inventoryApi';
import { useTheme } from '../theme/ThemeProvider';

export default function ServerSetupScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { config, defaultUrl, defaultKey, save } = useServer();
  const [url, setUrl] = useState(config.url || defaultUrl);
  const [key, setKey] = useState(config.key || defaultKey || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const connect = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await testServerConnection(url, key);
      await save({ url, key });
    } catch (connectionError) {
      setError(connectionError.message || 'Could not connect to the server.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView
      contentContainerStyle={[styles.container, { paddingTop: insets.top + 32 }]}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.title}>Connect to your server</Text>
      <Text style={styles.subtitle}>
        Start the inventory server on the Orange Pi, then enter its address and key.
      </Text>

      <View style={styles.card}>
        <Text style={styles.label}>Server URL</Text>
        <TextInput
          style={styles.input}
          placeholder="http://192.168.0.113:4000"
          placeholderTextColor={colors.muted}
          value={url}
          onChangeText={setUrl}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
        <Text style={styles.label}>Server key</Text>
        <TextInput
          style={styles.input}
          placeholder="Printed by the inventory server"
          placeholderTextColor={colors.muted}
          value={key}
          onChangeText={setKey}
          autoCapitalize="none"
          autoCorrect={false}
        />
        {defaultUrl && url !== defaultUrl ? (
          <Text style={styles.detected} onPress={() => setUrl(defaultUrl)}>
            Use detected address: {defaultUrl}
          </Text>
        ) : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <View style={styles.connect}>
          <Button title={busy ? 'Connecting...' : 'Connect'} onPress={connect} disabled={busy} />
        </View>
      </View>

      <Text style={styles.hint}>
        Data and photos are stored on the server. The phone keeps a local copy of the last synced
        data and should allow offline capture.
      </Text>
    </ScrollView>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    container: { flexGrow: 1, padding: 20, backgroundColor: colors.background },
    title: { fontSize: 28, fontWeight: '700', color: colors.text, marginBottom: 8 },
    subtitle: { color: colors.muted, fontSize: 15, marginBottom: 20, lineHeight: 21 },
    card: {
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      padding: 16,
    },
    label: { fontWeight: '600', color: colors.text, marginBottom: 6 },
    input: {
      backgroundColor: colors.inputBg,
      borderWidth: 1,
      borderColor: colors.border,
      color: colors.text,
      padding: 12,
      marginBottom: 14,
      borderRadius: 8,
    },
    detected: { color: colors.primary, fontWeight: '600', marginBottom: 10 },
    error: { color: '#b00020', marginBottom: 10 },
    connect: { marginTop: 2 },
    hint: { color: colors.muted, marginTop: 16, lineHeight: 20 },
  });
