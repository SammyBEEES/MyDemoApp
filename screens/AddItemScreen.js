import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, Text, TextInput, Button, Image, ScrollView, StyleSheet, Pressable, Modal, FlatList } from 'react-native';
import { Alert } from '../services/alert';
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { initDB } from '../db/init';
import { getAllBoxes, getPurchases } from '../services/inventoryRepo';
import { saveNewItem, saveNewPurchase } from '../services/capture';
import { lookupProduct, searchProducts, lookupBarcodeOptions } from '../services/barcodeLookup';
import BarcodeScanner from '../components/BarcodeScanner';
import PhotoPicker from '../components/PhotoPicker';
import { useTheme } from '../theme/ThemeProvider';

const LAST_BOX_KEY = 'inventory.lastBoxId';

const formatDate = (ts) => {
  if (!ts) return '';
  return new Date(ts).toLocaleDateString();
};

const purchaseLabel = (purchase) =>
  purchase?.name?.trim() || `Purchase ${formatDate(purchase?.purchaseDate) || 'undated'}`;

export default function AddItemScreen({ route, navigation }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { boxId: initialBoxId, purchaseId: initialPurchaseId, purchaseName } = route.params || {};
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [category, setCategory] = useState('');
  const [barcode, setBarcode] = useState('');
  const [photos, setPhotos] = useState([]);
  const [condition, setCondition] = useState('New');
  const [paid, setPaid] = useState('');
  const [specifics, setSpecifics] = useState({});
  const [originalName, setOriginalName] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [scanOptions, setScanOptions] = useState([]);
  const [scanOptionsOpen, setScanOptionsOpen] = useState(false);
  const [pendingSaves, setPendingSaves] = useState(0);
  const [productSearchOpen, setProductSearchOpen] = useState(false);
  const [productQuery, setProductQuery] = useState('');
  const [productResults, setProductResults] = useState([]);
  const [searchingProduct, setSearchingProduct] = useState(false);
  const [boxId, setBoxId] = useState(initialBoxId || null);
  const [purchaseId, setPurchaseId] = useState(initialPurchaseId || null);
  const [boxes, setBoxes] = useState([]);
  const [purchases, setPurchases] = useState([]);
  const [activePicker, setActivePicker] = useState(null);
  const [scannerVisible, setScannerVisible] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupStatus, setLookupStatus] = useState('');
  const [saving, setSaving] = useState(false);

  const loadOptions = useCallback(async () => {
    try {
      await initDB();
      const [boxData, purchaseData] = await Promise.all([getAllBoxes(), getPurchases()]);
      const nextBoxes = boxData || [];
      setBoxes(nextBoxes);
      setPurchases(purchaseData || []);

      // If this screen was opened from a box, keep that box. Otherwise autofill
      // the box used for the most recently saved item.
      if (initialBoxId) {
        if (!nextBoxes.some((box) => box.id === initialBoxId)) setBoxId(null);
        return;
      }
      const stored = await AsyncStorage.getItem(LAST_BOX_KEY);
      if (stored && nextBoxes.some((box) => box.id === stored)) {
        setBoxId(stored);
      }
    } catch {
      setBoxes([]);
      setPurchases([]);
    }
  }, [initialBoxId]);

  useEffect(() => {
    loadOptions();
  }, [loadOptions]);

  const selectedBox = boxes.find((box) => box.id === boxId) || null;
  const selectedPurchase = purchases.find((purchase) => purchase.id === purchaseId) || null;

  const applyProduct = (product) => {
    if (!product) return;
    if (product.name) {
      setName((current) => (current.trim() ? current : product.name));
      if (product.originalName) setOriginalName(product.originalName);
    }
    if (product.description) {
      setDescription((current) => (current.trim() ? current : product.description));
    }
    if (product.category) setCategory((current) => (current.trim() ? current : product.category));
    if (product.barcode) setBarcode((current) => current || String(product.barcode));
    if (product.specifics && Object.keys(product.specifics).length) {
      setSpecifics((current) => ({ ...product.specifics, ...current }));
    }
  };

  const openProductSearch = () => {
    setProductQuery('');
    setProductResults([]);
    setProductSearchOpen(true);
  };

  const runProductSearch = async () => {
    const query = productQuery.trim();
    if (!query || searchingProduct) return;
    setSearchingProduct(true);
    try {
      const results = await searchProducts(query);
      setProductResults(results);
      if (results.length === 0) {
        Alert.alert('No matches', 'Try fewer words, or enter the details manually.');
      }
    } catch {
      Alert.alert('Search failed', 'Could not search for products right now.');
    } finally {
      setSearchingProduct(false);
    }
  };

  const fillFromBarcode = async (code) => {
    const trimmed = String(code || '').trim();
    if (!trimmed) return;
    setLookingUp(true);
    setLookupStatus('Looking up product...');
    try {
      const options = await lookupBarcodeOptions(trimmed);
      if (options.length === 0) {
        setLookupStatus('No product info found. You can fill in the details manually.');
        return;
      }
      applyProduct(options[0]);
      if (options.length > 1) {
        setScanOptions(options);
        setLookupStatus(`Filled in the first of ${options.length} matches.`);
      } else {
        setScanOptions([]);
        setLookupStatus(
          options[0].source ? `Filled in details from ${options[0].source}.` : 'Filled in details.'
        );
      }
    } catch {
      setLookupStatus('Product lookup failed. You can fill in the details manually.');
    } finally {
      setLookingUp(false);
    }
  };

  const handleScanned = (code) => {
    setBarcode(code);
    setScannerVisible(false);
    fillFromBarcode(code);
  };

  const rememberBox = async (id) => {
    try {
      if (id) {
        await AsyncStorage.setItem(LAST_BOX_KEY, id);
      } else {
        await AsyncStorage.removeItem(LAST_BOX_KEY);
      }
    } catch {}
  };

  const takePhotoQuick = async () => {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (permission.status !== 'granted') {
        Alert.alert('Permission needed', 'Camera permission is required.');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({ quality: 0.7 });
      if (!result.canceled && result.assets?.[0]) {
        setPhotos((current) => [...current, result.assets[0].uri]);
      }
    } catch {
      Alert.alert('Error', 'Could not open the camera.');
    }
  };

  const persistItem = async (snapshot) => {
    await initDB();

    // One-off buy: no purchase chosen but an amount entered, so create a
    // matching purchase automatically (keeps cost basis and mileage intact).
    let effectivePurchaseId = snapshot.purchaseId || null;
    if (snapshot.paid !== null && snapshot.paid > 0 && !effectivePurchaseId) {
      const created = await saveNewPurchase(
        {
          name: snapshot.name,
          cost: snapshot.paid,
          quantity: snapshot.quantity,
          purchaseDate: Date.now(),
          notes: 'Created automatically when adding a single item',
        },
        []
      );
      effectivePurchaseId = created?.id || null;
    }

    const { queued } = await saveNewItem(
      {
        boxId: snapshot.boxId || null,
        purchaseId: effectivePurchaseId,
        name: snapshot.name,
        description: snapshot.description,
        quantity: snapshot.quantity,
        category: snapshot.category,
        barcode: snapshot.barcode,
        condition: snapshot.condition,
        specifics: snapshot.specifics,
        originalName: snapshot.originalName || null,
      },
      snapshot.photos
    );
    await rememberBox(snapshot.boxId);
    return { queued };
  };

  const save = async (stay = false) => {
    if (!name.trim()) {
      Alert.alert('Missing name', 'Please enter a name');
      return;
    }
    if (saving) return;

    const parsedPaid = paid.trim() ? parseFloat(paid) : null;
    if (parsedPaid !== null && (!Number.isFinite(parsedPaid) || parsedPaid < 0)) {
      Alert.alert('Invalid amount', 'Enter what you paid as a number.');
      return;
    }

    const snapshot = {
      boxId,
      purchaseId,
      name: name.trim(),
      description: description.trim(),
      quantity: parseInt(quantity, 10) || 1,
      category: category.trim(),
      barcode: barcode.trim(),
      condition,
      specifics,
      originalName,
      paid: parsedPaid,
      photos: [...photos],
    };

    if (stay) {
      // Reset immediately and save in the background so the next item can start.
      resetForm();
      setPendingSaves((count) => count + 1);
      persistItem(snapshot)
        .then(({ queued }) => {
          if (queued) {
            Alert.alert(
              'Saved on this phone',
              'The server was unreachable, so an item is waiting to upload. Open Pending Uploads from the My Boxes screen.'
            );
          }
        })
        .catch((error) => {
          Alert.alert('Could not save item', error.message || 'Try again.');
        })
        .finally(() => setPendingSaves((count) => Math.max(0, count - 1)));
      return;
    }

    // Single save also runs in the background: leave immediately, report later.
    navigation.goBack();
    setPendingSaves((count) => count + 1);
    persistItem(snapshot)
      .then(({ queued }) => {
        if (queued) {
          Alert.alert(
            'Saved on this phone',
            'The server was unreachable, so this item is waiting to upload. Open Pending Uploads from the My Boxes screen.'
          );
        }
      })
      .catch((error) => {
        Alert.alert('Could not save item', error.message || 'Try again.');
      })
      .finally(() => setPendingSaves((count) => Math.max(0, count - 1)));
  };

  const resetForm = () => {
    setName('');
    setDescription('');
    setQuantity('1');
    setCategory('');
    setBarcode('');
    setPhotos([]);
    setCondition('New');
    setPaid('');
    setSpecifics({});
    setOriginalName('');
    setLookupStatus('');
  };

  const openPicker = (mode) => {
    setActivePicker(mode);
  };

  const choosePickerValue = (value) => {
    if (activePicker === 'box') {
      setBoxId(value);
    } else {
      setPurchaseId(value);
    }
    setActivePicker(null);
  };

  const pickerData = activePicker === 'box' ? boxes : purchases;
  const pickerTitle = activePicker === 'box' ? 'Assign to Box' : 'Assign to Purchase';
  const pickerNoneLabel = activePicker === 'box' ? 'No box' : 'No purchase';
  const pickerEmptyLabel =
    activePicker === 'box'
      ? 'No boxes yet. Create one from the My Boxes screen.'
      : 'No purchases yet. Create one from the Purchases screen.';
  const pickerLabel = (item) => (activePicker === 'box' ? item.name : purchaseLabel(item));
  const pickerMeta = (item) => {
    if (activePicker === 'box') return item.description || '';
    return [formatDate(item.purchaseDate), item.itemCount ? `${item.itemCount} item(s)` : null]
      .filter(Boolean)
      .join(' • ');
  };

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={[styles.container, { paddingBottom: 24 }]}
        keyboardShouldPersistTaps="handled"
      >
      {purchaseName ? <Text style={styles.hint}>Adding to purchase: {purchaseName}</Text> : null}

      <View style={styles.nameRow}>
        <TextInput
          style={[styles.input, styles.nameInput, styles.nameInputFlex]}
          placeholder="Item name"
          placeholderTextColor={colors.muted}
          value={name}
          onChangeText={setName}
        />
        <Button title="Search" onPress={openProductSearch} />
      </View>
      {barcode ? <Text style={styles.barcodeLine}>Barcode {barcode}</Text> : null}
      {lookupStatus ? <Text style={styles.hint}>{lookupStatus}</Text> : null}
      {scanOptions.length > 1 ? (
        <Pressable onPress={() => setScanOptionsOpen(true)} hitSlop={8}>
          <Text style={styles.linkText}>Not it? Choose from {scanOptions.length} matches</Text>
        </Pressable>
      ) : null}
      <Pressable onPress={openProductSearch} hitSlop={8} style={styles.linkRow}>
        <Text style={styles.linkText}>Search eBay by title</Text>
      </Pressable>

      <View style={styles.conditionRow}>
        {['New', 'Used', 'For parts'].map((option) => (
          <Pressable
            key={option}
            onPress={() => setCondition(option)}
            style={[styles.conditionOption, condition === option && styles.conditionOptionActive]}
          >
            <Text style={[styles.conditionText, condition === option && styles.conditionTextActive]}>
              {option}
            </Text>
          </Pressable>
        ))}
      </View>

      <PhotoPicker photos={photos} onChange={setPhotos} label="Photos" hideButtons />

      <Pressable style={styles.detailsToggle} onPress={() => setDetailsOpen((value) => !value)}>
        <Text style={styles.detailsText}>{detailsOpen ? 'Hide details' : 'More details'}</Text>
      </Pressable>

      {detailsOpen ? (
        <View>
          <TextInput
            style={[styles.input, styles.multiline]}
            placeholder="Description"
            placeholderTextColor={colors.muted}
            value={description}
            onChangeText={setDescription}
            multiline
          />
          <View style={styles.inlineRow}>
            <View style={styles.quantityField}>
              <Text style={styles.label}>Quantity</Text>
              <TextInput
                style={styles.input}
                placeholder="1"
                placeholderTextColor={colors.muted}
                value={quantity}
                onChangeText={setQuantity}
                keyboardType="numeric"
              />
            </View>
            <View style={styles.categoryField}>
              <Text style={styles.label}>Paid</Text>
              <TextInput
                style={styles.input}
                placeholder="$"
                placeholderTextColor={colors.muted}
                value={paid}
                onChangeText={setPaid}
                keyboardType="decimal-pad"
              />
            </View>
            <View style={styles.categoryField}>
              <Text style={styles.label}>Category</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. Tools"
                placeholderTextColor={colors.muted}
                value={category}
                onChangeText={setCategory}
              />
            </View>
          </View>

          <Text style={styles.label}>Box</Text>
          <Pressable style={styles.picker} onPress={() => openPicker('box')}>
            <Text style={selectedBox ? styles.pickerValue : styles.pickerPlaceholder}>
              {selectedBox ? selectedBox.name : 'None'}
            </Text>
            <Text style={styles.pickerHint}>Change</Text>
          </Pressable>

          <Text style={styles.label}>Purchase</Text>
          <Pressable style={styles.picker} onPress={() => openPicker('purchase')}>
            <Text style={selectedPurchase ? styles.pickerValue : styles.pickerPlaceholder}>
              {selectedPurchase ? purchaseLabel(selectedPurchase) : 'None'}
            </Text>
            <Text style={styles.pickerHint}>Change</Text>
          </Pressable>

          {Object.keys(specifics).length ? (
            <View style={styles.specificsBox}>
              {Object.entries(specifics).map(([key, value]) => (
                <Text key={key} style={styles.specificsText}>
                  {key}: {String(value)}
                </Text>
              ))}
            </View>
          ) : null}

          <Text style={styles.label}>Barcode</Text>
          <View style={styles.scanRow}>
            <TextInput
              style={[styles.input, styles.flex, styles.scanInput]}
              placeholder="Barcode / UPC"
              placeholderTextColor={colors.muted}
              value={barcode}
              onChangeText={setBarcode}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              onSubmitEditing={() => fillFromBarcode(barcode)}
            />
            <Button title="Scan" onPress={() => setScannerVisible(true)} />
          </View>
          <View style={styles.lookupRow}>
            <Button
              title={lookingUp ? 'Looking up...' : 'Look Up Barcode'}
              onPress={() => fillFromBarcode(barcode)}
              disabled={lookingUp || !barcode.trim()}
            />
            <Button title="Find by Name" onPress={() => setProductSearchOpen(true)} />
          </View>
        </View>
      ) : null}

      <Modal
        visible={scanOptionsOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setScanOptionsOpen(false)}
      >
        <View style={styles.modalBg}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>Which one is it?</Text>
            <FlatList
              data={scanOptions}
              keyExtractor={(option, index) => `${option.name}-${index}`}
              renderItem={({ item: option }) => (
                <Pressable
                  style={styles.option}
                  onPress={() => {
                    applyProduct(option);
                    setScanOptionsOpen(false);
                    setLookupStatus(`Filled in details from ${option.source || 'the catalog'}.`);
                  }}
                >
                  <Text style={styles.optionName} numberOfLines={2}>
                    {option.name}
                  </Text>
                  {option.category ? (
                    <Text style={styles.optionMeta} numberOfLines={1}>
                      {option.category}
                    </Text>
                  ) : null}
                </Pressable>
              )}
            />
            <Button title="None of these" onPress={() => setScanOptionsOpen(false)} />
          </View>
        </View>
      </Modal>

      <Modal
        visible={activePicker !== null}
        animationType="slide"
        transparent
        onRequestClose={() => setActivePicker(null)}
      >
        <View style={styles.modalBg}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>{pickerTitle}</Text>
            <FlatList
              data={pickerData}
              keyExtractor={(item) => item.id}
              ListHeaderComponent={
                <Pressable style={styles.option} onPress={() => choosePickerValue(null)}>
                  <Text style={styles.optionName}>{pickerNoneLabel}</Text>
                </Pressable>
              }
              ListEmptyComponent={<Text style={styles.modalEmpty}>{pickerEmptyLabel}</Text>}
              renderItem={({ item }) => {
                const meta = pickerMeta(item);
                return (
                  <Pressable style={styles.option} onPress={() => choosePickerValue(item.id)}>
                    <Text style={styles.optionName}>{pickerLabel(item)}</Text>
                    {meta ? <Text style={styles.optionMeta}>{meta}</Text> : null}
                  </Pressable>
                );
              }}
            />
            <Button title="Cancel" onPress={() => setActivePicker(null)} />
          </View>
        </View>
      </Modal>

      <Modal
        visible={productSearchOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setProductSearchOpen(false)}
      >
        <View style={styles.modalBg}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>Search eBay</Text>
            <TextInput
              style={styles.input}
              placeholder="Title or set number, e.g. LEGO 76142"
              placeholderTextColor={colors.muted}
              value={productQuery}
              onChangeText={setProductQuery}
              autoCorrect={false}
              returnKeyType="search"
              onSubmitEditing={runProductSearch}
            />
            <Button
              title={searchingProduct ? 'Searching...' : 'Search'}
              onPress={runProductSearch}
              disabled={searchingProduct}
            />
            <FlatList
              data={productResults}
              keyExtractor={(item, index) => `${item.name}-${index}`}
              style={styles.productList}
              renderItem={({ item }) => (
                <Pressable
                  style={styles.productRow}
                  onPress={() => {
                    applyProduct(item);
                    setProductSearchOpen(false);
                  }}
                >
                  {item.imageUrl ? (
                    <Image source={{ uri: item.imageUrl }} style={styles.productThumb} />
                  ) : (
                    <View style={styles.productThumb} />
                  )}
                  <View style={styles.productInfo}>
                    <Text style={styles.optionName} numberOfLines={2}>
                      {item.name}
                    </Text>
                    <Text style={styles.optionMeta} numberOfLines={1}>
                      {[item.specifics?.Brand, item.specifics?.Model, item.category]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                </Pressable>
              )}
            />
            <Button title="Cancel" onPress={() => setProductSearchOpen(false)} />
          </View>
        </View>
      </Modal>

      <BarcodeScanner
        key={scannerVisible ? 'scanner-open' : 'scanner-closed'}
        visible={scannerVisible}
        onClose={() => setScannerVisible(false)}
        onScanned={handleScanned}
      />
      </ScrollView>

      {pendingSaves > 0 ? (
        <Text style={styles.pendingText}>Saving {pendingSaves} item(s)…</Text>
      ) : null}
      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 10 }]}>
        <View style={styles.bottomRow}>
          <Pressable style={styles.quickButton} onPress={() => setScannerVisible(true)}>
            <Text style={styles.quickText}>Scan</Text>
          </Pressable>
          <Pressable
            style={[styles.quickButton, styles.quickButtonAlt]}
            onPress={takePhotoQuick}
          >
            <Text style={[styles.quickText, styles.quickTextAlt]}>Take photo</Text>
          </Pressable>
        </View>
        <View style={styles.bottomRow}>
          <Pressable style={[styles.quickButton, styles.saveButton]} onPress={() => save(true)}>
            <Text style={styles.quickText}>Save & Add Another</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    container: { padding: 16, backgroundColor: colors.background },
    bottomBar: {
      gap: 10,
      paddingHorizontal: 16,
      paddingTop: 10,
      backgroundColor: colors.background,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    bottomRow: { flexDirection: 'row', gap: 12 },
    pendingText: { color: colors.muted, fontSize: 12, textAlign: 'center', paddingBottom: 6 },
    saveButton: { backgroundColor: '#2e7d32' },
    title: { fontSize: 24, fontWeight: '700', color: colors.text, marginBottom: 12 },
    quickRow: { flexDirection: 'row', gap: 12, marginBottom: 14 },
    quickButton: {
      flex: 1,
      backgroundColor: colors.primary,
      borderRadius: 12,
      paddingVertical: 26,
      alignItems: 'center',
      justifyContent: 'center',
    },
    quickButtonAlt: {
      backgroundColor: colors.card,
      borderWidth: 2,
      borderColor: colors.primary,
    },
    quickText: { color: '#fff', fontWeight: '800', fontSize: 18 },
    quickTextAlt: { color: colors.primary },
    nameInput: { fontSize: 18, fontWeight: '700' },
    nameRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    nameInputFlex: { flex: 1, marginBottom: 0 },
    barcodeLine: { color: colors.muted, fontSize: 12, marginBottom: 10 },
    linkText: { color: colors.primary, fontWeight: '700', marginBottom: 8 },
    linkRow: { alignSelf: 'flex-start' },
    detailsToggle: {
      paddingVertical: 16,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      marginTop: 12,
      marginBottom: 4,
    },
    detailsText: { color: colors.primary, fontWeight: '700', fontSize: 16 },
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
    multiline: { minHeight: 80, textAlignVertical: 'top' },
    inlineRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
    quantityField: { width: 90 },
    categoryField: { flex: 1 },
    picker: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: colors.inputBg,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      padding: 12,
      marginBottom: 10,
    },
    pickerValue: { color: colors.text, flexShrink: 1 },
    pickerPlaceholder: { color: colors.muted },
    pickerHint: { color: colors.primary, fontWeight: '600', marginLeft: 12 },
    flex: { flex: 1, marginBottom: 0 },
    scanRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
    scanInput: { marginRight: 0 },
    lookupRow: { marginBottom: 10, gap: 8 },
    hint: { color: colors.muted, marginBottom: 10 },
    specificsBox: { marginBottom: 12 },
    specificsText: { color: colors.muted, fontSize: 13 },
    productList: { maxHeight: 300, marginVertical: 10 },
    productRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
    productThumb: {
      width: 44,
      height: 44,
      borderRadius: 6,
      marginRight: 10,
      backgroundColor: colors.thumb,
    },
    productInfo: { flex: 1 },
    conditionRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
    conditionOption: {
      flex: 1,
      paddingVertical: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
    },
    conditionOptionActive: { borderColor: colors.primary, borderWidth: 2, paddingVertical: 9 },
    conditionText: { color: colors.muted, fontWeight: '600' },
    conditionTextActive: { color: colors.primary },
    row: { flexDirection: 'row', justifyContent: 'space-around', marginBottom: 12 },
    saveRow: { marginTop: 8 },
    modalBg: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: 20 },
    modal: {
      backgroundColor: colors.card,
      borderRadius: 14,
      padding: 18,
      maxHeight: '70%',
      borderWidth: 1,
      borderColor: colors.border,
    },
    modalTitle: { fontSize: 24, fontWeight: '800', color: colors.text, marginBottom: 12 },
    modalEmpty: { color: colors.muted, marginBottom: 12 },
    option: {
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      marginBottom: 8,
      backgroundColor: colors.cardAlt,
    },
    optionName: { color: colors.text, fontWeight: '600' },
    optionMeta: { color: colors.muted, fontSize: 13, marginTop: 2 },
  });
