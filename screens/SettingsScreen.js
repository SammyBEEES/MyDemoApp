import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Button } from 'react-native';
import { Alert } from '../services/alert';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useServer } from '../contexts/ServerContext';
import { testServerConnection } from '../services/inventoryApi';
import { useTheme } from '../theme/ThemeProvider';

const OPTIONS = [
  { value: 'system', label: 'System', description: 'Match your device appearance' },
  { value: 'light', label: 'Light', description: 'Always use light mode' },
  { value: 'dark', label: 'Dark', description: 'Always use dark mode' },
];

export default function SettingsScreen() {
  const { mode, setMode, colors } = useTheme();
  const { config, clear } = useServer();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [testing, setTesting] = useState(false);

  const testConnection = async () => {
    setTesting(true);
    try {
      await testServerConnection(config.url, config.key);
      Alert.alert('Connected', 'The inventory server is reachable.');
    } catch (error) {
      Alert.alert('Connection failed', error.message || 'Could not reach the server.');
    } finally {
      setTesting(false);
    }
  };

  const changeServer = () => {
    Alert.alert(
      'Change server?',
      'You will be asked for the server URL and key again. Your data stays on the server.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Change', onPress: () => clear() },
      ]
    );
  };

  return (
    <View style={[styles.container, { paddingBottom: insets.bottom + 16 }]}>
      <Text style={styles.sectionTitle}>Appearance</Text>
      {OPTIONS.map((option) => {
        const selected = mode === option.value;
        return (
          <Pressable
            key={option.value}
            onPress={() => setMode(option.value)}
            style={({ pressed }) => [
              styles.option,
              selected && styles.optionSelected,
              pressed && styles.optionPressed,
            ]}
          >
            <View style={styles.optionText}>
              <Text style={styles.optionLabel}>{option.label}</Text>
              <Text style={styles.optionDescription}>{option.description}</Text>
            </View>
            <View style={[styles.radio, selected && styles.radioSelected]}>
              {selected ? <View style={styles.radioDot} /> : null}
            </View>
          </Pressable>
        );
      })}

      <Text style={[styles.sectionTitle, styles.serverTitle]}>Server</Text>
      <View style={styles.serverCard}>
        <Text style={styles.optionLabel}>{config.url || 'Not configured'}</Text>
        <Text style={styles.optionDescription}>
          Local inventory server on the Orange Pi. Data and photos stay there.
        </Text>
        <View style={styles.serverActions}>
          <Button
            title={testing ? 'Testing...' : 'Test Connection'}
            onPress={testConnection}
            disabled={testing}
          />
          <Button title="Change Server" color="#b00020" onPress={changeServer} />
        </View>
      </View>
    </View>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background, padding: 16 },
    sectionTitle: {
      color: colors.muted,
      fontSize: 13,
      fontWeight: '700',
      letterSpacing: 0.8,
      textTransform: 'uppercase',
      marginBottom: 12,
      marginLeft: 4,
    },
    option: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      padding: 16,
      marginBottom: 12,
    },
    optionSelected: { borderColor: colors.primary, borderWidth: 2, padding: 15 },
    optionPressed: { opacity: 0.75 },
    optionText: { flex: 1, marginRight: 12 },
    optionLabel: { color: colors.text, fontSize: 16, fontWeight: '600', marginBottom: 2 },
    optionDescription: { color: colors.muted, fontSize: 13 },
    radio: {
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 2,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    radioSelected: { borderColor: colors.primary },
    radioDot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      backgroundColor: colors.primary,
    },
    serverTitle: { marginTop: 12 },
    serverCard: {
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      padding: 16,
    },
    serverActions: { marginTop: 12, gap: 10 },
  });
