import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  Button,
  Image,
  FlatList,
  Modal,
  ActivityIndicator,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { recordSale, findItemByBarcode, searchItems, getAllItems } from '../services/inventoryRepo';
import { lookupProduct } from '../services/barcodeLookup';
import BarcodeScanner from '../components/BarcodeScanner';
import { persistImage } from '../services/imageStorage';
import { todayDateInput, parseDateInput } from '../services/dateUtils';
import { Alert } from '../services/alert';
import { useTheme } from '../theme/ThemeProvider';
import DateField from '../components/DateField';

const CHANNELS = [
  { key: 'local', label: 'Local' },
  { key: 'ebay', label: 'eBay' },
  { key: 'reverb', label: 'Reverb' },
  { key: 'other', label: 'Other' },
];

export default function RecordSaleScreen({ navigation, route }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const presetNotes = route?.params?.notes || '';

  const [name, setName] = useState(route?.params?.name || '');
  const [price, setPrice] = useState('');
  const [shippingCost, setShippingCost] = useState('');
  const [date, setDate] = useState(todayDateInput());
  const [channel, setChannel] = useState('local');
  const [buyer, setBuyer] = useState('');
  const [notes, setNotes] = useState(presetNotes);
  const [photo, setPhoto] = useState(null);
  const [barcode, setBarcode] = useState('');
  const [linkedItem, setLinkedItem] = useState(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [linkedQuantity, setLinkedQuantity] = useState('1');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTerm, setPickerTerm] = useState('');
  const [pickerItems, setPickerItems] = useState([]);
  const [pickerLoading, setPickerLoading] = useState(false);

  useEffect(() => {
    if (!pickerOpen) return undefined;
    let alive = true;
    const timer = setTimeout(async () => {
      try {
        const query = pickerTerm.trim();
        const data = query ? await searchItems(query) : await getAllItems();
        if (!alive) return;
        setPickerItems(
          (data || []).filter(
            (item) => item.status !== 'sold' && (Number(item.quantity) || 0) > 0
          )
        );
      } catch {
        if (alive) setPickerItems([]);
      } finally {
        if (alive) setPickerLoading(false);
      }
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [pickerOpen, pickerTerm]);

  const openPicker = () => {
    setPickerTerm('');
    setPickerItems([]);
    setPickerLoading(true);
    setPickerOpen(true);
  };

  const selectItem = (item) => {
    setLinkedItem(item);
    setName(item.name);
    setLinkedQuantity('1');
    setPickerOpen(false);
  };

  const pickPhoto = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.7,
      });
      if (!result.canceled && result.assets?.[0]) setPhoto(result.assets[0].uri);
    } catch {
      Alert.alert('Error', 'Could not open your photo library.');
    }
  };

  const takePhoto = async () => {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (permission.status !== 'granted') {
        Alert.alert('Permission needed', 'Camera permission is required.');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({ quality: 0.7 });
      if (!result.canceled && result.assets?.[0]) setPhoto(result.assets[0].uri);
    } catch {
      Alert.alert('Error', 'Could not open the camera.');
    }
  };

  const handleScan = async (code) => {
    setScannerOpen(false);
    setBarcode(code);
    try {
      const item = await findItemByBarcode(code);
      if (item) {
        Alert.alert(
          'Already in inventory',
          `${item.name} is in your inventory. Connect this sale to it (stock will be reduced)?`,
          [
            { text: 'Not now', style: 'cancel', onPress: () => setName(item.name) },
            {
              text: 'Connect',
              onPress: () => {
                setLinkedItem(item);
                setName(item.name);
                setLinkedQuantity('1');
              },
            },
          ]
        );
        return;
      }

      const product = await lookupProduct(code);
      if (product?.name) {
        setName(product.name);
        setNotes((current) => current || (product.source ? `Barcode ${code} · ${product.source}` : ''));
      } else {
        setName((current) => current || `Item ${code}`);
      }
    } catch {
      setName((current) => current || `Item ${code}`);
    }
  };

  const save = async () => {
    if (saving) return;
    if (!name.trim()) {
      Alert.alert('Item needed', 'What did you sell?');
      return;
    }
    const amount = parseFloat(price);
    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert('Price needed', 'Enter what you sold it for.');
      return;
    }
    const soldDate = parseDateInput(date);
    if (date.trim() && soldDate === null) {
      Alert.alert('Invalid date', 'Use YYYY-MM-DD.');
      return;
    }
    let quantity = 1;
    if (linkedItem) {
      const inStock = Math.max(1, Number(linkedItem.quantity) || 1);
      quantity = Math.max(1, parseInt(linkedQuantity, 10) || 1);
      if (quantity > inStock) {
        Alert.alert('Too many', `Only ${inStock} in stock.`);
        return;
      }
    }

    if (shippingCost.trim()) {
      const check = parseFloat(shippingCost);
      if (!Number.isFinite(check) || check < 0) {
        Alert.alert('Invalid shipping', 'Enter what you paid to ship as a number.');
        return;
      }
    }

    setSaving(true);
    try {
      let photoUri = null;
      if (photo) {
        photoUri = await persistImage(photo, 'sale.jpg', 'uploads');
      }
      const parsedShippingCost = shippingCost.trim() ? parseFloat(shippingCost) : 0;
      await recordSale({
        ...(linkedItem ? { itemId: linkedItem.id, quantity } : {}),
        itemName: name.trim(),
        channel,
        salePrice: amount,
        shippingCost:
          Number.isFinite(parsedShippingCost) && parsedShippingCost > 0 ? parsedShippingCost : 0,
        soldDate: soldDate || Date.now(),
        buyer: buyer.trim() || null,
        notes: notes.trim() || null,
        photoUri,
      });
      navigation.goBack();
    } catch (error) {
      Alert.alert('Could not save', error.message || 'Try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView
      contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 32 }]}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.hint}>
        Pick an item from inventory so it comes out of stock, or record a sale not tied to
        anything you've catalogued.
      </Text>

      <Text style={styles.label}>Item sold</Text>
      <View style={styles.scanRow}>
        <TextInput
          style={[styles.input, styles.scanInput]}
          value={name}
          onChangeText={setName}
          placeholder="e.g. LEGO 75359"
          placeholderTextColor={colors.muted}
        />
        <Button title="Scan" onPress={() => setScannerOpen(true)} />
      </View>
      {barcode ? <Text style={styles.hint}>Barcode {barcode}</Text> : null}
      {!linkedItem ? (
        <View style={styles.pickButtonRow}>
          <Button title="Pick from inventory" onPress={openPicker} />
        </View>
      ) : null}
      {linkedItem ? (
        <View style={styles.linkedBox}>
          <Text style={styles.linkedText}>Connected to: {linkedItem.name}</Text>
          <Text style={styles.linkedSub}>
            In stock: {linkedItem.quantity}
            {linkedItem.category ? ` · ${linkedItem.category}` : ''}
          </Text>
          {(Number(linkedItem.quantity) || 1) > 1 ? (
            <>
              <Text style={styles.label}>Quantity sold</Text>
              <TextInput
                style={styles.input}
                value={linkedQuantity}
                onChangeText={setLinkedQuantity}
                keyboardType="numeric"
                placeholder="1"
                placeholderTextColor={colors.muted}
              />
            </>
          ) : null}
          <Button title="Remove link" color="#b00020" onPress={() => setLinkedItem(null)} />
        </View>
      ) : null}

      <View style={styles.row}>
        <View style={styles.half}>
          <Text style={styles.label}>Sold for</Text>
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
          <Text style={styles.label}>Date</Text>
          <DateField
            style={styles.input}
            textStyle={{ color: colors.text }}
            value={date}
            onChange={setDate}
            placeholder="Select date"
          />
        </View>
      </View>

      <Text style={styles.label}>Shipping cost (optional)</Text>
      <TextInput
        style={styles.input}
        value={shippingCost}
        onChangeText={setShippingCost}
        keyboardType="decimal-pad"
        placeholder="What you paid to ship, e.g. 8.50"
        placeholderTextColor={colors.muted}
      />

      <Text style={styles.label}>Channel</Text>
      <View style={styles.channels}>
        {CHANNELS.map((option) => (
          <TouchableOpacity
            key={option.key}
            style={[styles.channel, channel === option.key && styles.channelActive]}
            onPress={() => setChannel(option.key)}
          >
            <Text style={[styles.channelText, channel === option.key && styles.channelTextActive]}>
              {option.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <Text style={styles.label}>Buyer (optional)</Text>
      <TextInput
        style={styles.input}
        value={buyer}
        onChangeText={setBuyer}
        placeholder="Name or username"
        placeholderTextColor={colors.muted}
      />

      <Text style={styles.label}>Notes (optional)</Text>
      <TextInput
        style={[styles.input, styles.notes]}
        value={notes}
        onChangeText={setNotes}
        multiline
        placeholder="Where it sold, condition..."
        placeholderTextColor={colors.muted}
      />

      <Text style={styles.label}>Photo (optional)</Text>
      {photo ? (
        <View style={styles.photoWrap}>
          <Image source={{ uri: photo }} style={styles.photo} />
          <Button title="Remove photo" onPress={() => setPhoto(null)} />
        </View>
      ) : (
        <View style={styles.row}>
          <View style={styles.half}>
            <Button title="Take Photo" onPress={takePhoto} />
          </View>
          <View style={styles.half}>
            <Button title="Choose Photo" onPress={pickPhoto} />
          </View>
        </View>
      )}

      <View style={styles.actions}>
        <Button
          title={saving ? 'Saving...' : 'Record sale'}
          color="#2e7d32"
          onPress={save}
          disabled={saving}
        />
      </View>
      <Modal
        visible={pickerOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setPickerOpen(false)}
      >
        <View style={styles.modalBg}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>Pick from inventory</Text>
            <TextInput
              style={styles.input}
              value={pickerTerm}
              onChangeText={(text) => {
                setPickerTerm(text);
                setPickerLoading(true);
              }}
              placeholder="Search name, category, barcode..."
              placeholderTextColor={colors.muted}
              autoFocus
              autoCorrect={false}
            />
            {pickerLoading ? (
              <ActivityIndicator style={styles.pickerLoader} color={colors.primary} />
            ) : (
              <FlatList
                data={pickerItems}
                keyExtractor={(item) => item.id}
                keyboardShouldPersistTaps="handled"
                style={styles.pickList}
                ListEmptyComponent={
                  <Text style={styles.empty}>No in-stock items match.</Text>
                }
                renderItem={({ item }) => (
                  <TouchableOpacity
                    style={styles.pickRow}
                    activeOpacity={0.75}
                    onPress={() => selectItem(item)}
                  >
                    {item.imageUri ? (
                      <Image source={{ uri: item.imageUri }} style={styles.pickThumb} />
                    ) : (
                      <View style={[styles.pickThumb, styles.pickThumbPlaceholder]} />
                    )}
                    <View style={styles.pickInfo}>
                      <Text style={styles.pickName} numberOfLines={2}>
                        {item.name}
                      </Text>
                      <Text style={styles.pickMeta} numberOfLines={1}>
                        {[item.category, `Qty ${item.quantity}`, item.barcode]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                    </View>
                  </TouchableOpacity>
                )}
              />
            )}
            <View style={styles.modalActions}>
              <Button title="Cancel" onPress={() => setPickerOpen(false)} />
            </View>
          </View>
        </View>
      </Modal>
      <BarcodeScanner
        visible={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScanned={handleScan}
      />
    </ScrollView>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    container: { padding: 16, backgroundColor: colors.background },
    hint: { color: colors.muted, fontSize: 13, marginBottom: 12, lineHeight: 18 },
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
    scanRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
    scanInput: { flex: 1, marginBottom: 0 },
    pickButtonRow: { marginBottom: 10 },
    linkedBox: {
      gap: 8,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      padding: 10,
      marginBottom: 10,
    },
    linkedText: { color: colors.text, fontSize: 14, fontWeight: '600' },
    linkedSub: { color: colors.muted, fontSize: 12 },
    modalBg: {
      flex: 1,
      backgroundColor: colors.overlay,
      justifyContent: 'center',
      padding: 16,
    },
    modal: {
      backgroundColor: colors.card,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 16,
      maxHeight: '85%',
    },
    modalTitle: {
      color: colors.text,
      fontSize: 18,
      fontWeight: '800',
      marginBottom: 10,
    },
    pickerLoader: { marginVertical: 24 },
    pickList: { maxHeight: 380 },
    empty: { color: colors.muted, textAlign: 'center', marginVertical: 20 },
    pickRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    pickThumb: { width: 52, height: 52, borderRadius: 8, backgroundColor: colors.thumb },
    pickThumbPlaceholder: { backgroundColor: colors.inputBg },
    pickInfo: { flex: 1 },
    pickName: { color: colors.text, fontWeight: '600' },
    pickMeta: { color: colors.muted, fontSize: 12, marginTop: 2 },
    modalActions: { marginTop: 10, alignItems: 'flex-end' },
    half: { flex: 1 },
    channels: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
    channel: {
      minWidth: '22%',
      paddingVertical: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
    },
    channelActive: { borderColor: colors.primary, borderWidth: 2, paddingVertical: 9 },
    channelText: { color: colors.muted, fontWeight: '600' },
    channelTextActive: { color: colors.primary },
    notes: { minHeight: 70, textAlignVertical: 'top' },
    photoWrap: { marginBottom: 10, gap: 8 },
    photo: { width: '100%', height: 160, borderRadius: 10 },
    actions: { marginTop: 8 },
  });
