import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  TouchableOpacity,
  Image,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { searchItems } from '../services/inventoryRepo';
import { useTheme } from '../theme/ThemeProvider';

export default function SearchScreen({ navigation, route }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [term, setTerm] = useState(route?.params?.term || '');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const query = term.trim();
    if (!query) {
      setResults([]);
      setError('');
      setLoading(false);
      return undefined;
    }

    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const data = await searchItems(query);
        setResults(data);
        setError('');
      } catch (e) {
        setError(e.message || 'Search failed.');
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [term]);

  const renderItem = ({ item }) => (
    <TouchableOpacity
      style={styles.row}
      activeOpacity={0.75}
      onPress={() => navigation.navigate('ItemDetail', { item })}
    >
      {item.imageUri ? (
        <Image source={{ uri: item.imageUri }} style={styles.thumb} />
      ) : (
        <View style={styles.thumbPlaceholder} />
      )}
      <View style={styles.info}>
        <Text style={styles.name} numberOfLines={2}>
          {item.name}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {[item.category, `Qty ${item.quantity}`].filter(Boolean).join(' · ')}
        </Text>
        {item.barcode ? (
          <Text style={styles.meta} numberOfLines={1}>
            {item.barcode}
          </Text>
        ) : null}
      </View>
      {item.status === 'sold' ? (
        <Text style={styles.sold}>SOLD</Text>
      ) : (
        <TouchableOpacity
          style={styles.sellButton}
          onPress={() => navigation.navigate('ItemDetail', { item, openSale: true })}
          hitSlop={6}
        >
          <Text style={styles.sellText}>Sell</Text>
        </TouchableOpacity>
      )}
    </TouchableOpacity>
  );

  return (
    <View style={styles.container}>
      <View style={styles.searchBar}>
        <TextInput
          style={styles.input}
          value={term}
          onChangeText={setTerm}
          placeholder="Search name, category, barcode, eBay ID..."
          placeholderTextColor={colors.muted}
          autoFocus
          autoCorrect={false}
          returnKeyType="search"
        />
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {loading ? <Text style={styles.message}>Searching...</Text> : null}
      {!loading && !error && term.trim() && results.length === 0 ? (
        <Text style={styles.message}>No items match “{term.trim()}”.</Text>
      ) : null}
      <FlatList
        data={results}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[{ paddingBottom: insets.bottom + 24 }, styles.list]}
      />
    </View>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    searchBar: { paddingHorizontal: 16, paddingTop: 12 },
    input: {
      backgroundColor: colors.inputBg,
      borderWidth: 1,
      borderColor: colors.border,
      color: colors.text,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    list: { paddingHorizontal: 16, paddingTop: 12 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      padding: 10,
      marginBottom: 10,
    },
    thumb: { width: 52, height: 52, borderRadius: 8, marginRight: 12 },
    thumbPlaceholder: {
      width: 52,
      height: 52,
      borderRadius: 8,
      marginRight: 12,
      backgroundColor: colors.thumb,
    },
    info: { flex: 1 },
    name: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 2 },
    meta: { color: colors.muted, fontSize: 13 },
    sold: { color: '#2e7d32', fontWeight: '700', fontSize: 12, marginLeft: 8 },
    sellButton: {
      marginLeft: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 8,
      backgroundColor: '#2e7d32',
    },
    sellText: { color: '#ffffff', fontWeight: '700', fontSize: 13 },
    message: { color: colors.muted, textAlign: 'center', marginTop: 16 },
    error: { color: colors.error || '#b00020', textAlign: 'center', margin: 16 },
  });
