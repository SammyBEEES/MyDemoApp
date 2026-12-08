import React, { useMemo, useState } from 'react';
import { View, Text, TextInput, ScrollView, Button, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { verifyEbayListing, publishEbayListing } from '../services/ebay';
import { Alert } from '../services/alert';
import { useTheme } from '../theme/ThemeProvider';

const money = (value) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(value) || 0);

const SPECIFIC_FIELDS = [
  ['Type', 'e.g. Action Figure'],
  ['Brand', 'e.g. Hasbro'],
  ['Model', 'e.g. Grimlock'],
  ['MPN', 'Manufacturer part number'],
];

export default function ListEbayScreen({ route, navigation }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { item } = route.params || {};

  const [title, setTitle] = useState(item?.name || '');
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState(String(item?.quantity || 1));
  const [condition, setCondition] = useState(item?.condition || 'New');
  const [categoryId, setCategoryId] = useState('261068');
  const [weightMajor, setWeightMajor] = useState('1');
  const [weightMinor, setWeightMinor] = useState('0');
  const [dims, setDims] = useState({ length: '10', width: '8', depth: '4' });
  const [specifics, setSpecifics] = useState(() => ({
    Type: '',
    Brand: '',
    Model: '',
    MPN: '',
    ...(item?.specifics || {}),
  }));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const pictures = useMemo(() => {
    if (Array.isArray(item?.photos) && item.photos.length > 0) return item.photos;
    return item?.imageUri ? [item.imageUri] : [];
  }, [item]);

  const payload = () => ({
    itemId: item?.id,
    title: title.trim().slice(0, 80),
    description: item?.description || title.trim(),
    price: Number(parseFloat(price)) || 0,
    quantity: Math.max(1, Number(quantity) || 1),
    condition,
    categoryId: categoryId.trim(),
    specifics: Object.fromEntries(
      Object.entries(specifics).filter(([, value]) => String(value || '').trim())
    ),
    pictures,
    shipping: {
      type: 'calculated',
      weightMajor: Number(weightMajor) || 0,
      weightMinor: Number(weightMinor) || 0,
      length: Number(dims.length) || 0,
      width: Number(dims.width) || 0,
      depth: Number(dims.depth) || 0,
    },
  });

  const validate = () => {
    if (!title.trim()) return 'Enter a title.';
    if (!(Number(parseFloat(price)) > 0)) return 'Enter a price.';
    if (!categoryId.trim()) return 'Enter a category ID.';
    if (!specifics.Type?.trim()) return 'eBay requires the "Type" item specific.';
    return null;
  };

  const run = async (publish) => {
    const problem = validate();
    if (problem) {
      Alert.alert('Missing details', problem);
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      const data = publish ? await publishEbayListing(payload()) : await verifyEbayListing(payload());
      setResult(data);
      if (!data.ok) {
        const first = data.errors?.[0]?.message || data.error || 'eBay rejected the listing.';
        Alert.alert('eBay says', first);
      } else if (publish) {
        Alert.alert('Listed', `Item ${data.itemId || ''} is live on eBay.`);
        navigation.goBack();
      }
    } catch (error) {
      Alert.alert('Failed', error.message || 'Could not reach the eBay proxy.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView
      contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 32 }]}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.hint}>
        {pictures.length} photo(s) · fixed price, GTC · calculated shipping from Massachusetts
      </Text>

      <Text style={styles.label}>Title</Text>
      <TextInput style={styles.input} value={title} onChangeText={setTitle} maxLength={80} />

      <View style={styles.row}>
        <View style={styles.half}>
          <Text style={styles.label}>Price (USD)</Text>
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
          <Text style={styles.label}>Quantity</Text>
          <TextInput
            style={styles.input}
            value={quantity}
            onChangeText={setQuantity}
            keyboardType="numeric"
          />
        </View>
      </View>

      <Text style={styles.label}>Condition</Text>
      <TextInput style={styles.input} value={condition} onChangeText={setCondition} />

      <Text style={styles.label}>eBay category ID</Text>
      <TextInput
        style={styles.input}
        value={categoryId}
        onChangeText={setCategoryId}
        keyboardType="numeric"
      />

      <Text style={styles.sectionTitle}>Shipping (calculated)</Text>
      <View style={styles.row}>
        <View style={styles.half}>
          <Text style={styles.label}>Weight (lb)</Text>
          <TextInput
            style={styles.input}
            value={weightMajor}
            onChangeText={setWeightMajor}
            keyboardType="numeric"
          />
        </View>
        <View style={styles.half}>
          <Text style={styles.label}>Weight (oz)</Text>
          <TextInput
            style={styles.input}
            value={weightMinor}
            onChangeText={setWeightMinor}
            keyboardType="numeric"
          />
        </View>
      </View>
      <View style={styles.row}>
        {[
          ['length', 'Length (in)'],
          ['width', 'Width (in)'],
          ['depth', 'Height (in)'],
        ].map(([field, label]) => (
          <View key={field} style={styles.half}>
            <Text style={styles.label}>{label}</Text>
            <TextInput
              style={styles.input}
              value={dims[field]}
              onChangeText={(value) => setDims((current) => ({ ...current, [field]: value }))}
              keyboardType="decimal-pad"
            />
          </View>
        ))}
      </View>

      <Text style={styles.sectionTitle}>Item specifics</Text>
      {SPECIFIC_FIELDS.map(([field, placeholder]) => (
        <View key={field}>
          <Text style={styles.label}>{field}</Text>
          <TextInput
            style={styles.input}
            value={specifics[field] || ''}
            onChangeText={(value) => setSpecifics((current) => ({ ...current, [field]: value }))}
            placeholder={placeholder}
            placeholderTextColor={colors.muted}
          />
        </View>
      ))}

      {result ? (
        <View style={styles.result}>
          <Text style={styles.resultTitle}>eBay: {result.ack || (result.ok ? 'OK' : 'Rejected')}</Text>
          {(result.errors || []).map((error, index) => (
            <Text key={`${error.code}-${index}`} style={styles.resultError}>
              {error.code}: {error.message}
            </Text>
          ))}
          {result.fees?.Fee ? (
            <Text style={styles.resultLine}>
              Fees:{' '}
              {result.fees.Fee.filter((fee) => Number(fee.Fee) > 0)
                .map((fee) => `${fee.Name} ${money(fee.Fee)}`)
                .join(', ') || 'none'}
            </Text>
          ) : null}
        </View>
      ) : null}

      <View style={styles.actions}>
        <Button title={busy ? 'Working...' : 'Verify with eBay'} onPress={() => run(false)} disabled={busy} />
        <Button
          title={busy ? 'Working...' : 'Publish to eBay'}
          color="#2e7d32"
          onPress={() => run(true)}
          disabled={busy}
        />
      </View>
      <Text style={styles.footnote}>
        Verify checks every field without creating a listing. Publish creates it for real.
      </Text>
    </ScrollView>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    container: { padding: 16, backgroundColor: colors.background },
    hint: { color: colors.muted, marginBottom: 12 },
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
    result: {
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      padding: 12,
      marginBottom: 12,
    },
    resultTitle: { color: colors.text, fontWeight: '700', marginBottom: 6 },
    resultError: { color: '#b00020', fontSize: 13, marginBottom: 4 },
    resultLine: { color: colors.muted, fontSize: 13 },
    actions: { gap: 10, marginTop: 4 },
    footnote: { color: colors.muted, fontSize: 12, marginTop: 10, fontStyle: 'italic' },
  });
