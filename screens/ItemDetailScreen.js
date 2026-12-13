import React, { useCallback, useMemo, useState } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  Button,
  ScrollView,
  Modal,
  TextInput,
  TouchableOpacity,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { initDB } from '../db/init';
import { getPurchaseForItem, recordSale, updateItem, getItemById } from '../services/inventoryRepo';
import BarcodeScanner from '../components/BarcodeScanner';
import PhotoPicker from '../components/PhotoPicker';
import { uploadPhotoList } from '../services/imageStorage';
import { Alert } from '../services/alert';
import { ebayListingUrl, ebayCompsUrl } from '../services/ebayLinks';
import { useTheme } from '../theme/ThemeProvider';

const DetailRow = ({ label, value, styles }) => (
  <View style={styles.row}>
    <Text style={styles.rowLabel}>{label}</Text>
    <Text style={styles.rowValue}>{value}</Text>
  </View>
);

const purchaseLabel = (purchase) =>
  purchase?.name?.trim() ||
  `Purchase ${purchase?.purchaseDate ? new Date(purchase.purchaseDate).toLocaleDateString() : ''}`.trim();

export default function ItemDetailScreen({ route, navigation }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { item: initialItem, openSale: openSaleOnMount } = route.params || {};
  const [item, setItem] = useState(initialItem);
  const [purchase, setPurchase] = useState(null);
  const itemId = item?.id;

  const [saleOpen, setSaleOpen] = useState(Boolean(openSaleOnMount));
  const [saleChannel, setSaleChannel] = useState('local');
  const [saleQuantity, setSaleQuantity] = useState('1');
  const [salePrice, setSalePrice] = useState('');
  const [shippingCharged, setShippingCharged] = useState('');
  const [fees, setFees] = useState('');
  const [shippingCost, setShippingCost] = useState('');
  const [buyer, setBuyer] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [barcodeValue, setBarcodeValue] = useState(item?.barcode || '');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [photos, setPhotos] = useState(() => {
    if (Array.isArray(initialItem?.photos) && initialItem.photos.length) return initialItem.photos;
    return initialItem?.imageUri ? [initialItem.imageUri] : [];
  });
  const [photosOpen, setPhotosOpen] = useState(false);
  const [savingPhotos, setSavingPhotos] = useState(false);

  const openSale = () => {
    setSaleChannel('local');
    setSaleQuantity('1');
    setSalePrice('');
    setShippingCharged('');
    setFees('');
    setShippingCost('');
    setBuyer('');
    setNotes('');
    setSaleOpen(true);
  };

  const money = (value) => {
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const netProceeds = money(salePrice) + money(shippingCharged) - money(fees) - money(shippingCost);

  const savePhotos = async () => {
    if (savingPhotos) return;
    setSavingPhotos(true);
    try {
      const { uris } = await uploadPhotoList(photos, 'items');
      await updateItem(item.id, { photoUris: uris, imageUri: uris[0] || null });
      setPhotos(uris);
      setPhotosOpen(false);
    } catch (error) {
      Alert.alert('Could not save photos', error.message || 'Try again.');
    } finally {
      setSavingPhotos(false);
    }
  };

  const saveSale = async () => {
    if (saving) return;
    if (!salePrice.trim() || money(salePrice) <= 0) {
      Alert.alert('Sale price required', 'Enter what the buyer paid.');
      return;
    }
    const inStock = Math.max(1, Number(item.quantity) || 1);
    const quantity = Math.max(1, parseInt(saleQuantity, 10) || 1);
    if (quantity > inStock) {
      Alert.alert('Too many', `Only ${inStock} in stock.`);
      return;
    }
    setSaving(true);
    try {
      const result = await recordSale({
        itemId: item.id,
        quantity,
        channel: saleChannel,
        salePrice: money(salePrice),
        shippingCharged: money(shippingCharged),
        fees: money(fees),
        shippingCost: money(shippingCost),
        buyer: buyer.trim() || null,
        notes: notes.trim() || null,
        soldDate: Date.now(),
      });
      const sale = result?.sale || {};
      const net = netProceeds;
      const profit = net - (Number(sale.costBasis) || 0);
      setSaleOpen(false);
      Alert.alert(
        'Sale recorded',
        `${quantity} × ${item.name}\nNet: ${formatCurrency(net)}\nProfit: ${formatCurrency(profit)}`
      );
      navigation.goBack();
    } catch (error) {
      Alert.alert('Could not record sale', error.message || 'Try again.');
    } finally {
      setSaving(false);
    }
  };

  const loadPurchase = useCallback(async () => {
    if (!itemId) return;
    try {
      await initDB();
      const data = await getPurchaseForItem(itemId);
      setPurchase(data || null);
    } catch (e) {
      console.log(e);
    }
  }, [itemId]);

  useFocusEffect(
    useCallback(() => {
      loadPurchase();
    }, [loadPurchase])
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        if (!initialItem?.id) return;
        try {
          const fresh = await getItemById(initialItem.id);
          if (!active || !fresh) return;
          setItem(fresh);
          setBarcodeValue(fresh.barcode || '');
          setPhotos(
            Array.isArray(fresh.photos) && fresh.photos.length
              ? fresh.photos
              : fresh.imageUri
                ? [fresh.imageUri]
                : []
          );
        } catch {
          // keep showing what we have
        }
      })();
      return () => {
        active = false;
      };
    }, [initialItem?.id])
  );

  if (!item) {
    return (
      <View style={styles.container}>
        <Text style={styles.empty}>No item</Text>
      </View>
    );
  }

  const formatCurrency = (value) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
    }).format(value || 0);

  const formatDate = (ts) => (ts ? new Date(ts).toLocaleDateString() : '-');

  return (
    <>
    <ScrollView contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 32 }]}>
      {photos.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.gallery}>
          {photos.map((uri, index) => (
            <Image key={`${uri}-${index}`} source={{ uri }} style={styles.galleryImage} />
          ))}
        </ScrollView>
      ) : null}
      <Text style={styles.title}>{item.name}</Text>
      <View style={styles.card}>
        <DetailRow label="Description" value={item.description || '-'} styles={styles} />
        <DetailRow label="Quantity" value={String(item.quantity)} styles={styles} />
        <DetailRow label="Condition" value={item.condition || 'New'} styles={styles} />
        {item.originalName && item.originalName !== item.name ? (
          <DetailRow label="Catalog name" value={item.originalName} styles={styles} />
        ) : null}
        {Object.entries(item.specifics || {}).map(([key, value]) => (
          <DetailRow key={key} label={key} value={String(value)} styles={styles} />
        ))}
        <DetailRow label="Category" value={item.category || '-'} styles={styles} />
        <DetailRow label="Barcode" value={barcodeValue || '-'} styles={styles} />
        {item.ebayItemId ? (
          <DetailRow label="eBay" value={String(item.ebayItemId)} styles={styles} />
        ) : null}
      </View>
      {item.ebayItemId ? <Text style={styles.linked}>Linked to eBay: {item.ebayItemId}</Text> : null}

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Purchase</Text>
        {purchase ? (
          <View style={styles.card}>
            <DetailRow label="Lot" value={purchaseLabel(purchase)} styles={styles} />
            <DetailRow label="Total paid" value={formatCurrency(purchase.cost)} styles={styles} />
            {purchase.quantity ? (
              <DetailRow label="Lot quantity" value={String(purchase.quantity)} styles={styles} />
            ) : null}
            {purchase.quantity ? (
              <DetailRow
                label="Cost per unit"
                value={formatCurrency(purchase.cost / purchase.quantity)}
                styles={styles}
              />
            ) : null}
            <DetailRow label="Date purchased" value={formatDate(purchase.purchaseDate)} styles={styles} />
            <DetailRow
              label="Distance driven"
              value={purchase.distanceDriven ? `${purchase.distanceDriven} mi` : '-'}
              styles={styles}
            />
            <DetailRow label="Supplier" value={purchase.supplier || '-'} styles={styles} />
            <View style={styles.purchaseAction}>
              <Button
                title="View Purchase"
                onPress={() => navigation.navigate('PurchaseDetail', { purchase })}
              />
            </View>
          </View>
        ) : (
          <Text style={styles.empty}>This item is not grouped under a purchase.</Text>
        )}
      </View>

      {item.status === 'sold' ? <Text style={styles.soldBadge}>Sold</Text> : null}
      {item.listingStatus === 'listed' ? (
        <Text style={styles.soldBadge}>Listed on eBay{item.ebayItemId ? ` #${item.ebayItemId}` : ''}</Text>
      ) : null}

      <View style={styles.actions}>
        {item.ebayItemId ? (
          <Button
            title="View on eBay"
            onPress={() => Linking.openURL(ebayListingUrl(item.ebayItemId))}
          />
        ) : null}
        <Button title="eBay sold comps" onPress={() => Linking.openURL(ebayCompsUrl(item.name))} />
        <Button title="List on eBay" onPress={() => navigation.navigate('ListEbay', { item })} />
        <Button
          title="Facebook Marketplace post"
          onPress={() => navigation.navigate('Marketplace', { item })}
        />
        <Button title="Link to eBay Listing" onPress={() => navigation.navigate('LinkEbay', { item })} />
        <Button title="Edit item" onPress={() => navigation.navigate('EditItem', { item })} />
        <Button
          title={photos.length ? 'Edit photos' : 'Add photos'}
          onPress={() => setPhotosOpen(true)}
        />
        <Button title={barcodeValue ? 'Change barcode' : 'Set barcode'} onPress={() => setScannerOpen(true)} />
        <Button title="Mark as Sold" color="#2e7d32" onPress={openSale} />
        <Button title="Back" onPress={() => navigation.goBack()} />
      </View>
    </ScrollView>
    <Modal
      visible={saleOpen}
      transparent
      animationType="slide"
      onRequestClose={() => setSaleOpen(false)}
    >
      <View style={styles.modalBg}>
        <View style={styles.modal}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
            <Text style={styles.modalTitle}>Mark as sold</Text>

            <Text style={styles.label}>Channel</Text>
            <View style={styles.channels}>
              {[
                { key: 'local', label: 'Local' },
                { key: 'ebay', label: 'eBay' },
                { key: 'reverb', label: 'Reverb' },
                { key: 'other', label: 'Other' },
              ].map((option) => (
                <TouchableOpacity
                  key={option.key}
                  style={[styles.channel, saleChannel === option.key && styles.channelActive]}
                  onPress={() => setSaleChannel(option.key)}
                >
                  <Text
                    style={[
                      styles.channelText,
                      saleChannel === option.key && styles.channelTextActive,
                    ]}
                  >
                    {option.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.label}>Quantity sold ({item.quantity} in stock)</Text>
            <TextInput
              style={styles.input}
              value={saleQuantity}
              onChangeText={setSaleQuantity}
              keyboardType="numeric"
              placeholder="1"
              placeholderTextColor={colors.muted}
            />

            <Text style={styles.label}>Sale price *</Text>
            <TextInput
              style={styles.input}
              value={salePrice}
              onChangeText={setSalePrice}
              keyboardType="decimal-pad"
              placeholder="0.00"
              placeholderTextColor={colors.muted}
            />

            <Text style={styles.label}>Shipping charged to buyer</Text>
            <TextInput
              style={styles.input}
              value={shippingCharged}
              onChangeText={setShippingCharged}
              keyboardType="decimal-pad"
              placeholder="0.00"
              placeholderTextColor={colors.muted}
            />

            <Text style={styles.label}>Fees (eBay / payment)</Text>
            <TextInput
              style={styles.input}
              value={fees}
              onChangeText={setFees}
              keyboardType="decimal-pad"
              placeholder="0.00"
              placeholderTextColor={colors.muted}
            />

            <Text style={styles.label}>Shipping cost you paid</Text>
            <TextInput
              style={styles.input}
              value={shippingCost}
              onChangeText={setShippingCost}
              keyboardType="decimal-pad"
              placeholder="0.00"
              placeholderTextColor={colors.muted}
            />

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
              style={[styles.input, styles.notesInput]}
              value={notes}
              onChangeText={setNotes}
              multiline
              placeholder="Where it sold, condition notes..."
              placeholderTextColor={colors.muted}
            />

            <Text style={styles.net}>Net: {formatCurrency(netProceeds)}</Text>

            <View style={styles.modalActions}>
              <Button
                title={saving ? 'Saving...' : 'Record sale'}
                onPress={saveSale}
                disabled={saving}
              />
              <Button title="Cancel" onPress={() => setSaleOpen(false)} />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
    <Modal
      visible={photosOpen}
      animationType="slide"
      transparent
      onRequestClose={() => setPhotosOpen(false)}
    >
      <View style={styles.modalBg}>
        <View style={styles.modal}>
          <ScrollView contentContainerStyle={styles.modalContent}>
            <Text style={styles.modalTitle}>Photos</Text>
            <PhotoPicker photos={photos} onChange={setPhotos} label="Item photos" />
            <Button
              title={savingPhotos ? 'Saving...' : 'Save photos'}
              onPress={savePhotos}
              disabled={savingPhotos}
            />
            <View style={styles.modalSpacer} />
            <Button title="Cancel" onPress={() => setPhotosOpen(false)} />
          </ScrollView>
        </View>
      </View>
    </Modal>

    <BarcodeScanner
      visible={scannerOpen}
      onClose={() => setScannerOpen(false)}
      onScanned={async (code) => {
        setScannerOpen(false);
        try {
          await updateItem(item.id, { barcode: code });
          setBarcodeValue(code);
          Alert.alert('Barcode saved', `${code} is now linked to this item.`);
        } catch (error) {
          Alert.alert('Could not save', error.message || 'Try again.');
        }
      }}
    />
    </>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    container: { padding: 16, backgroundColor: colors.background },
    empty: { color: colors.muted, textAlign: 'center', marginTop: 24 },
    title: { fontSize: 24, fontWeight: '700', color: colors.text, marginBottom: 12 },
    gallery: { marginBottom: 12 },
    galleryImage: { width: 220, height: 180, borderRadius: 12, marginRight: 10 },
    card: {
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      paddingHorizontal: 14,
      marginBottom: 12,
    },
    row: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    rowLabel: { color: colors.muted, fontWeight: '600', marginRight: 12 },
    rowValue: { color: colors.text, flexShrink: 1, textAlign: 'right' },
    linked: { color: colors.success, marginBottom: 12, fontWeight: '600' },
    actions: { gap: 10, marginTop: 8 },
    section: { marginBottom: 16 },
    sectionTitle: { fontSize: 18, fontWeight: '700', color: colors.text, marginBottom: 8 },
    purchaseAction: { paddingVertical: 12 },
    soldBadge: {
      color: '#2e7d32',
      fontWeight: '700',
      fontSize: 15,
      marginBottom: 12,
    },
    modalBg: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: 16 },
    modal: {
      backgroundColor: colors.card,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      maxHeight: '85%',
    },
    modalContent: { padding: 18 },
    modalTitle: { fontSize: 20, fontWeight: '700', color: colors.text, marginBottom: 12 },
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
    notesInput: { minHeight: 70, textAlignVertical: 'top' },
    channels: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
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
    net: { color: colors.text, fontWeight: '700', fontSize: 16, marginTop: 4, marginBottom: 12 },
    modalActions: { gap: 10 },
    modalSpacer: { height: 10 },
  });
