import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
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
  const [advancedOpen, setAdvancedOpen] = useState(false);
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
      contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 12 }]}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.hint}>
        Pick from inventory to reduce stock, or record a standalone sale.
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
        <TouchableOpacity
          style={styles.scanButton}
          onPress={() => setScannerOpen(true)}
          activeOpacity={0.8}
        >
          <Text style={styles.scanButtonText}>Scan</Text>
        </TouchableOpacity>
      </View>
      {barcode ? <Text style={styles.hint}>Barcode {barcode}</Text> : null}
      {!linkedItem ? (
        <TouchableOpacity
          style={styles.bigOutlineButton}
          onPress={openPicker}
          activeOpacity={0.8}
        >
          <Text style={styles.bigOutlineButtonText}>Pick from inventory</Text>
        </TouchableOpacity>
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
          <TouchableOpacity
            style={styles.removeLinkButton}
            onPress={() => setLinkedItem(null)}
            activeOpacity={0.8}
          >
            <Text style={styles.removeLinkText}>Remove link</Text>
          </TouchableOpacity>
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
          <Text style={styles.label}>Shipping</Text>
          <TextInput
            style={styles.input}
            value={shippingCost}
            onChangeText={setShippingCost}
            keyboardType="decimal-pad"
            placeholder="0.00"
            placeholderTextColor={colors.muted}
          />
        </View>
        <View style={styles.half}>
          <Text style={styles.label}>Date</Text>
          <DateField
            style={[styles.input, styles.dateInputCompact]}
            textStyle={{ color: colors.text, fontSize: 14 }}
            value={date}
            onChange={setDate}
            placeholder="Date"
            hideIcon
          />
        </View>
      </View>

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

      <TouchableOpacity
        style={styles.advancedToggle}
        onPress={() => setAdvancedOpen((value) => !value)}
        activeOpacity={0.7}
      >
        <Text style={styles.advancedToggleText}>
          {advancedOpen ? '▾ Hide advanced (buyer, notes)' : '▸ Advanced (buyer, notes)'}
        </Text>
      </TouchableOpacity>
      {advancedOpen ? (
        <>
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
        </>
      ) : null}

      <Text style={styles.label}>Photo (optional)</Text>
      {photo ? (
        <View style={styles.photoWrap}>
          <Image source={{ uri: photo }} style={styles.photo} />
          <TouchableOpacity
            style={styles.removeLinkButton}
            onPress={() => setPhoto(null)}
            activeOpacity={0.8}
          >
            <Text style={styles.removeLinkText}>Remove photo</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.photoButtons}>
          <TouchableOpacity style={styles.photoButton} onPress={takePhoto} activeOpacity={0.8}>
            <Text style={styles.photoButtonText}>Take photo</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.photoButton} onPress={pickPhoto} activeOpacity={0.8}>
            <Text style={styles.photoButtonText}>Choose photo</Text>
          </TouchableOpacity>
        </View>
      )}

      <TouchableOpacity
        style={[styles.saveButton, saving && { opacity: 0.6 }]}
        onPress={save}
        disabled={saving}
        activeOpacity={0.85}
      >
        <Text style={styles.saveButtonText}>{saving ? 'Saving...' : 'Record sale'}</Text>
      </TouchableOpacity>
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
              <TouchableOpacity
                style={styles.cancelButton}
                onPress={() => setPickerOpen(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </TouchableOpacity>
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
    container: { padding: 12, backgroundColor: colors.background },
    hint: { color: colors.muted, fontSize: 13, marginBottom: 6, lineHeight: 17 },
    label: { fontWeight: '600', color: colors.text, marginBottom: 2, fontSize: 13 },
    advancedToggle: { paddingVertical: 8 },
    advancedToggleText: { color: colors.muted, fontWeight: '600', fontSize: 13 },
    input: {
      backgroundColor: colors.inputBg,
      borderWidth: 1,
      borderColor: colors.border,
      color: colors.text,
      paddingHorizontal: 10,
      paddingVertical: 9,
      marginBottom: 6,
      borderRadius: 9,
      fontSize: 15,
      minHeight: 42,
    },
    dateInputCompact: { paddingHorizontal: 7, justifyContent: 'center' },
    row: { flexDirection: 'row', gap: 8 },
    scanRow: { flexDirection: 'row', alignItems: 'stretch', gap: 8, marginBottom: 6 },
    scanInput: { flex: 1, marginBottom: 0 },
    scanButton: {
      minHeight: 42,
      paddingHorizontal: 16,
      borderRadius: 9,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    scanButtonText: { color: '#ffffff', fontWeight: '800', fontSize: 15 },
    bigOutlineButton: {
      minHeight: 44,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.primary,
      backgroundColor: colors.cardAlt,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 8,
    },
    bigOutlineButtonText: { color: colors.primary, fontWeight: '800', fontSize: 15 },
    linkedBox: {
      gap: 6,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      padding: 10,
      marginBottom: 8,
    },
    linkedText: { color: colors.text, fontSize: 15, fontWeight: '700' },
    linkedSub: { color: colors.muted, fontSize: 13 },
    removeLinkButton: {
      minHeight: 44,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: '#b00020',
      alignItems: 'center',
      justifyContent: 'center',
    },
    removeLinkText: { color: '#b00020', fontWeight: '800', fontSize: 15 },
    modalBg: {
      flex: 1,
      backgroundColor: colors.overlay,
      justifyContent: 'center',
      padding: 10,
    },
    modal: {
      backgroundColor: colors.card,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 14,
      maxHeight: '88%',
    },
    modalTitle: {
      color: colors.text,
      fontSize: 20,
      fontWeight: '800',
      marginBottom: 10,
    },
    pickerLoader: { marginVertical: 24 },
    pickList: { maxHeight: 380 },
    empty: { color: colors.muted, textAlign: 'center', marginVertical: 20 },
    pickRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 11,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    pickThumb: { width: 64, height: 64, borderRadius: 8, backgroundColor: colors.thumb },
    pickThumbPlaceholder: { backgroundColor: colors.inputBg },
    pickInfo: { flex: 1 },
    pickName: { color: colors.text, fontWeight: '700', fontSize: 15 },
    pickMeta: { color: colors.muted, fontSize: 13, marginTop: 2 },
    modalActions: { marginTop: 10, alignItems: 'flex-end' },
    cancelButton: {
      minHeight: 46,
      paddingHorizontal: 22,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cancelButtonText: { color: colors.text, fontWeight: '700', fontSize: 15 },
    half: { flex: 1 },
    channels: { flexDirection: 'row', gap: 8, marginBottom: 6 },
    channel: {
      flex: 1,
      minHeight: 42,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    channelActive: { borderColor: colors.primary, borderWidth: 2, backgroundColor: colors.inputBg },
    channelText: { color: colors.muted, fontWeight: '700', fontSize: 14 },
    channelTextActive: { color: colors.primary },
    notes: { minHeight: 46, maxHeight: 70, textAlignVertical: 'top' },
    photoWrap: { marginBottom: 8, gap: 6 },
    photo: { width: '100%', height: 120, borderRadius: 10 },
    photoButtons: { flexDirection: 'row', gap: 8, marginBottom: 8 },
    photoButton: {
      flex: 1,
      minHeight: 46,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.primary,
      backgroundColor: colors.cardAlt,
      alignItems: 'center',
      justifyContent: 'center',
    },
    photoButtonText: { color: colors.primary, fontWeight: '800', fontSize: 15 },
    saveButton: {
      minHeight: 52,
      borderRadius: 12,
      backgroundColor: '#2e7d32',
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 2,
    },
    saveButtonText: { color: '#ffffff', fontWeight: '800', fontSize: 17 },
  });
