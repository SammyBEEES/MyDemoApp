import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, Button, StyleSheet, Modal, TextInput, ScrollView, Image } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert } from '../services/alert';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { initDB } from '../db/init';
import { getPurchases, calculateMileage } from '../services/inventoryRepo';
import { listVoicePending } from '../services/voicePending';
import { loadStartAddresses, loadHomeAddress, loadWorkAddress } from '../services/startAddresses';
import { parseDateInput, todayDateInput } from '../services/dateUtils';
import PhotoPicker from '../components/PhotoPicker';
import { saveNewPurchase } from '../services/capture';
import { useTheme } from '../theme/ThemeProvider';
import DateField from '../components/DateField';

const purchaseLabel = (purchase) =>
  purchase?.name?.trim() ||
  `Purchase ${purchase?.purchaseDate ? new Date(purchase.purchaseDate).toLocaleDateString() : ''}`.trim();

export default function PurchasesScreen({ navigation }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [purchases, setPurchases] = useState([]);
  const [voicePending, setVoicePending] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalVisible, setModalVisible] = useState(false);
  const [name, setName] = useState('');
  const [cost, setCost] = useState('');
  const [lotQuantity, setLotQuantity] = useState('');
  const [distance, setDistance] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(todayDateInput());
  const [supplier, setSupplier] = useState('');
  const [pickupAddress, setPickupAddress] = useState('');
  const [startAddress, setStartAddress] = useState('');
  const [calculating, setCalculating] = useState(false);
  const [startAddresses, setStartAddresses] = useState([]);
  const [homeAddress, setHomeAddress] = useState('');
  const [workAddress, setWorkAddress] = useState('');
  const [endAtHome, setEndAtHome] = useState(true);
  const [oneWay, setOneWay] = useState(false);
  const [endAddress, setEndAddress] = useState('');
  const [shipped, setShipped] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [shippingCost, setShippingCost] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');

  const addressOptions = useMemo(() => {
    const seen = new Set();
    const list = [];
    for (const value of [...startAddresses, homeAddress, workAddress]) {
      const trimmed = String(value || '').trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(trimmed);
    }
    return list;
  }, [startAddresses, homeAddress, workAddress]);
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      await initDB();
      const [data, pendingVoice] = await Promise.all([
        getPurchases(),
        listVoicePending().catch(() => []),
      ]);
      setPurchases(data || []);
      setVoicePending(pendingVoice || []);
    } catch (e) {
      console.log(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
      loadStartAddresses()
        .then((list) => {
          setStartAddresses(list);
          setStartAddress((current) => current || list[0] || '');
        })
        .catch(() => {});
      loadHomeAddress()
        .then((home) => {
          setHomeAddress(home);
          setStartAddress((current) => current || home);
        })
        .catch(() => {});
      loadWorkAddress().then(setWorkAddress).catch(() => {});
    }, [load])
  );

  const total = purchases.reduce((sum, p) => sum + (parseFloat(p.cost) || 0), 0);

  const openCreate = () => {
    setPurchaseDate(todayDateInput());
    setShipped(false);
    setShippingCost('');
    setTrackingNumber('');
    setAdvancedOpen(false);
    setModalVisible(true);
  };

  const closeModal = () => {
    setModalVisible(false);
    setName('');
    setCost('');
    setLotQuantity('');
    setDistance('');
    setPurchaseDate(todayDateInput());
    setSupplier('');
    setPickupAddress('');
    setCalculating(false);
    setShipped(false);
    setShippingCost('');
    setTrackingNumber('');
    setAdvancedOpen(false);
    setNotes('');
    setPhotos([]);
  };

  const calculateDistance = async () => {
    if (calculating) return;
    if (!pickupAddress.trim() || !startAddress.trim()) {
      Alert.alert('Addresses needed', 'Enter where you started and the pickup address.');
      return;
    }
    setCalculating(true);
    try {
      const start = startAddress.trim();
      const isWork = workAddress.trim() && start.toLowerCase() === workAddress.trim().toLowerCase();
      const useHome = endAtHome && isWork && homeAddress.trim();
      const stop = endAddress.trim();

      let result;
      if (useHome) {
        result = await calculateMileage(start, pickupAddress.trim(), {
          end: homeAddress.trim(),
          subtract: true,
        });
      } else if (oneWay && stop) {
        result = await calculateMileage(start, pickupAddress.trim(), { end: stop });
      } else if (oneWay) {
        result = await calculateMileage(start, pickupAddress.trim(), { roundTrip: false });
      } else {
        result = await calculateMileage(start, pickupAddress.trim());
      }
      setDistance(String(result.miles ?? ''));
      await AsyncStorage.setItem('inventory.startAddress', start);
      const negative = Number(result.miles) < 0;
      const matched = [
        result.from ? `From: ${result.from}` : null,
        result.to ? `To: ${result.to}` : null,
        result.end ? `End: ${result.end}` : null,
      ]
        .filter(Boolean)
        .join('\n');
      const warnings = (result.warnings || [])
        .map((warning) => `⚠ ${warning.field}: ${warning.message}`)
        .join('\n');
      Alert.alert(
        warnings ? 'Check the addresses' : 'Miles calculated',
        (negative
          ? `${result.miles} mi — this stop was on the way home, so it offsets the earlier purchase.`
          : useHome
            ? `${result.miles} mi (pickup + home, minus the ${result.subtracted} mi commute)`
            : oneWay
              ? stop
                ? `${result.miles} mi (start → pickup → end)`
                : `${result.miles} mi one way`
              : `${result.miles} mi round trip`) +
          (warnings ? `\n\n${warnings}` : '') +
          (matched ? `\n\nMatched:\n${matched}` : '')
      );
    } catch (error) {
      Alert.alert('Could not calculate', error.message || 'Check the addresses and try again.');
    } finally {
      setCalculating(false);
    }
  };

  const createPurchase = async () => {
    if (saving) return;
    const parsedCost = cost.trim() ? parseFloat(cost) : 0;
    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      Alert.alert('Invalid cost', 'Enter the total paid as a number.');
      return;
    }
    const parsedLotQuantity = lotQuantity.trim() ? Number(lotQuantity) : null;
    if (
      parsedLotQuantity !== null &&
      (!Number.isInteger(parsedLotQuantity) || parsedLotQuantity < 0)
    ) {
      Alert.alert('Invalid quantity', 'Enter the number of items in the lot as a whole number.');
      return;
    }
    const parsedDistance = !shipped && distance.trim() ? parseFloat(distance) : null;
    if (parsedDistance !== null && !Number.isFinite(parsedDistance)) {
      Alert.alert('Invalid distance', 'Enter the distance driven as a number.');
      return;
    }
    const parsedShipping = shipped && shippingCost.trim() ? parseFloat(shippingCost) : null;
    if (parsedShipping !== null && (!Number.isFinite(parsedShipping) || parsedShipping < 0)) {
      Alert.alert('Invalid shipping', 'Enter what you paid for shipping as a number.');
      return;
    }
    // Shipping is added on top: the purchase's cost is the all-in total.
    const totalCost = parsedCost + (shipped ? parsedShipping || 0 : 0);
    const timestamp = parseDateInput(purchaseDate);
    if (purchaseDate.trim() && timestamp === null) {
      Alert.alert('Invalid date', 'Enter the purchase date as YYYY-MM-DD.');
      return;
    }
    setSaving(true);
    try {
      await initDB();
      const { id: createdId, queued } = await saveNewPurchase(
        {
          name: name.trim(),
          cost: totalCost,
          quantity: parsedLotQuantity,
          distanceDriven: parsedDistance,
          pickupAddress: shipped ? null : pickupAddress.trim() || null,
          startAddress: shipped ? null : startAddress.trim() || null,
          shipped: shipped ? 1 : 0,
          shippingCost: parsedShipping,
          trackingNumber: shipped ? trackingNumber.trim() || null : null,
          purchaseDate: timestamp || undefined,
          supplier: supplier.trim() || null,
          notes: notes.trim() || null,
        },
        photos
      );
      const created = {
        id: createdId,
        name: name.trim() || 'Purchase',
        cost: totalCost,
        quantity: parsedLotQuantity,
      };
      closeModal();
      load();
      if (queued) {
        Alert.alert(
          'Saved on this phone',
          'The server is unreachable, so this purchase is waiting to upload. Open Pending Uploads from the My Boxes screen when the server is back.'
        );
      } else if (createdId) {
        Alert.alert('Purchase saved', 'Add what you bought to this purchase now?', [
          { text: 'Later', style: 'cancel' },
          {
            text: 'Add item',
            onPress: () =>
              navigation.navigate('AddItem', {
                purchaseId: createdId,
                purchaseName: created.name,
              }),
          },
        ]);
      }
    } catch (error) {
      Alert.alert('Error', error.message || 'Failed to save purchase');
    } finally {
      setSaving(false);
    }
  };

  const formatCurrency = (value) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
    }).format(value || 0);

  const formatDate = (ts) => {
    if (!ts) return 'No date';
    return new Date(ts).toLocaleDateString();
  };

  const itemCountLabel = (purchase) => {
    const added = purchase.itemCount || 0;
    if (purchase.quantity != null) return `${added} of ${purchase.quantity} items added`;
    return `${added} item(s)`;
  };

  const renderItem = ({ item }) => (
    <TouchableOpacity
      style={styles.item}
      activeOpacity={0.75}
      onPress={() => navigation.navigate('PurchaseDetail', { purchase: item })}
    >
      {item.photoUris?.[0] ? (
        <Image source={{ uri: item.photoUris[0] }} style={styles.thumb} />
      ) : null}
      <View style={styles.info}>
        <Text style={styles.name}>{purchaseLabel(item)}</Text>
        <Text style={styles.meta}>
          {formatDate(item.purchaseDate)} • {itemCountLabel(item)}
          {item.shipped ? ' • shipped' : ''}
        </Text>
        {item.distanceDriven ? (
          <Text style={styles.meta}>{item.distanceDriven} mi driven</Text>
        ) : null}
        {item.supplier ? <Text style={styles.meta}>From {item.supplier}</Text> : null}
        {item.notes ? <Text style={styles.notes}>{item.notes}</Text> : null}
      </View>
      <Text style={styles.cost}>{formatCurrency(item.cost)}</Text>
    </TouchableOpacity>
  );

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Purchases</Text>
        <Text style={styles.subtitle}>
          Total spent: {formatCurrency(total)} ({purchases.length} lot(s))
        </Text>
      </View>
      {voicePending.length > 0 ? (
        <TouchableOpacity
          style={styles.voiceBanner}
          onPress={() => navigation.navigate('VoicePending')}
          activeOpacity={0.8}
        >
          <View style={styles.info}>
            <Text style={styles.voiceBannerTitle}>
              {voicePending.length} voice purchase{voicePending.length === 1 ? '' : 's'} to confirm
            </Text>
            <Text style={styles.meta}>Add mileage and confirm before they join Purchases</Text>
          </View>
          <Text style={styles.voiceBannerArrow}>Review →</Text>
        </TouchableOpacity>
      ) : null}
      {loading ? (
        <Text style={styles.message}>Loading...</Text>
      ) : purchases.length === 0 ? (
        <Text style={styles.empty}>
          No purchases yet. Tap the + button to record the items you bought in one lot.
        </Text>
      ) : (
        <FlatList
          data={purchases}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 96 }]}
        />
      )}
      <TouchableOpacity
        style={styles.fab}
        onPress={openCreate}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel="New purchase"
      >
        <Text style={styles.fabIcon}>+</Text>
      </TouchableOpacity>

      <Modal
        visible={modalVisible}
        animationType="slide"
        transparent
        onRequestClose={closeModal}
      >
        <View style={styles.modalBg}>
          <ScrollView
            style={styles.modal}
            contentContainerStyle={styles.modalContent}
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.modalTitle}>New Purchase</Text>
            <Text style={styles.label}>Name (optional)</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Storage unit lot"
              placeholderTextColor={colors.muted}
              value={name}
              onChangeText={setName}
            />
            <View style={styles.fieldRow}>
              <View style={styles.fieldHalf}>
                <Text style={styles.label}>{shipped ? 'Item price' : 'Total paid'}</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. 250"
                  placeholderTextColor={colors.muted}
                  value={cost}
                  onChangeText={setCost}
                  keyboardType="numeric"
                />
              </View>
              <View style={styles.fieldHalf}>
                <Text style={styles.label}>Qty</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. 40"
                  placeholderTextColor={colors.muted}
                  value={lotQuantity}
                  onChangeText={setLotQuantity}
                  keyboardType="numeric"
                />
              </View>
              <View style={styles.fieldHalf}>
                <Text style={styles.label}>Date</Text>
                <DateField
                  style={[styles.input, styles.dateInputCompact]}
                  textStyle={{ color: colors.text, fontSize: 14 }}
                  value={purchaseDate}
                  onChange={setPurchaseDate}
                  placeholder="Date"
                  hideIcon
                />
              </View>
            </View>
            {shipped ? (
              <Text style={styles.totalPreview}>
                Total cost: {formatCurrency((parseFloat(cost) || 0) + (parseFloat(shippingCost) || 0))}
              </Text>
            ) : null}
            <Text style={styles.label}>How you got it</Text>
            <View style={[styles.toggleRow, styles.toggleRowCompact]}>
              {[
                { key: false, label: 'Picked up' },
                { key: true, label: 'Shipped to me' },
              ].map((option) => (
                <TouchableOpacity
                  key={String(option.key)}
                  style={[styles.toggleOption, shipped === option.key && styles.toggleActive]}
                  onPress={() => setShipped(option.key)}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[styles.toggleText, shipped === option.key && styles.toggleTextActive]}
                  >
                    {option.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            {shipped ? (
              <View style={styles.fieldRow}>
                <View style={styles.fieldNarrow}>
                  <Text style={styles.label}>Shipping paid</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="e.g. 12"
                    placeholderTextColor={colors.muted}
                    value={shippingCost}
                    onChangeText={setShippingCost}
                    keyboardType="numeric"
                  />
                </View>
                <View style={styles.fieldWide}>
                  <Text style={styles.label}>Tracking (optional)</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Tracking number"
                    placeholderTextColor={colors.muted}
                    value={trackingNumber}
                    onChangeText={setTrackingNumber}
                    autoCapitalize="characters"
                  />
                </View>
              </View>
            ) : (
              <>
                <Text style={styles.label}>Started from</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Home address or town"
                  placeholderTextColor={colors.muted}
                  value={startAddress}
                  onChangeText={setStartAddress}
                />
                {addressOptions.length > 0 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.addressChipsScroll}
                    contentContainerStyle={styles.addressChipsRow}
                  >
                    {addressOptions.map((address) => {
                      const active = address === startAddress.trim();
                      const lower = address.trim().toLowerCase();
                      const chipLabel =
                        homeAddress && lower === homeAddress.trim().toLowerCase()
                          ? 'Home'
                          : workAddress && lower === workAddress.trim().toLowerCase()
                            ? 'Work'
                            : address;
                      return (
                        <TouchableOpacity
                          key={address}
                          style={[styles.addressChip, active && styles.addressChipActive]}
                          onPress={() => setStartAddress(address)}
                        >
                          <Text
                            style={[styles.addressChipText, active && styles.addressChipTextActive]}
                            numberOfLines={1}
                          >
                            {chipLabel}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                ) : null}
                {homeAddress && workAddress && startAddress.trim().toLowerCase() === workAddress.trim().toLowerCase() ? (
                  <TouchableOpacity
                    style={styles.checkRow}
                    onPress={() => setEndAtHome((value) => !value)}
                    activeOpacity={0.7}
                  >
                    <View style={[styles.checkbox, endAtHome && styles.checkboxOn]}>
                      {endAtHome ? <Text style={styles.checkMark}>✓</Text> : null}
                    </View>
                    <Text style={styles.checkLabel}>End at home, minus the normal commute</Text>
                  </TouchableOpacity>
                ) : null}
                <Text style={styles.label}>Destination</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Where you picked it up"
                  placeholderTextColor={colors.muted}
                  value={pickupAddress}
                  onChangeText={setPickupAddress}
                />
                {addressOptions.length > 0 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.addressChipsScroll}
                    contentContainerStyle={styles.addressChipsRow}
                  >
                    {addressOptions.map((address) => {
                      const active = address === pickupAddress.trim();
                      const lower = address.trim().toLowerCase();
                      const chipLabel =
                        homeAddress && lower === homeAddress.trim().toLowerCase()
                          ? 'Home'
                          : workAddress && lower === workAddress.trim().toLowerCase()
                            ? 'Work'
                            : address;
                      return (
                        <TouchableOpacity
                          key={`dest-${address}`}
                          style={[styles.addressChip, active && styles.addressChipActive]}
                          onPress={() => setPickupAddress(address)}
                        >
                          <Text
                            style={[styles.addressChipText, active && styles.addressChipTextActive]}
                            numberOfLines={1}
                          >
                            {chipLabel}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                ) : null}
                <View style={styles.calcWithToggle}>
                  <View style={[styles.toggleRow, styles.toggleRowInline]}>
                    {[
                      { key: false, label: 'Round trip' },
                      { key: true, label: 'One way' },
                    ].map((option) => (
                      <TouchableOpacity
                        key={String(option.key)}
                        style={[styles.toggleOption, oneWay === option.key && styles.toggleActive]}
                        onPress={() => setOneWay(option.key)}
                        activeOpacity={0.8}
                      >
                        <Text
                          style={[styles.toggleText, oneWay === option.key && styles.toggleTextActive]}
                        >
                          {option.label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <TouchableOpacity
                    style={styles.calcButton}
                    onPress={calculateDistance}
                    disabled={calculating}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.calcButtonText}>
                      {calculating ? '…' : 'Calculate trip'}
                    </Text>
                  </TouchableOpacity>
                </View>
                {oneWay ? (
                  <View style={styles.fieldRow}>
                    <View style={styles.fieldHalf}>
                      <Text style={styles.label}>Distance (mi)</Text>
                      <TextInput
                        style={styles.input}
                        placeholder="e.g. 45"
                        placeholderTextColor={colors.muted}
                        value={distance}
                        onChangeText={setDistance}
                        keyboardType="numeric"
                      />
                    </View>
                    <View style={styles.fieldWide}>
                      <Text style={styles.label}>Next stop (optional)</Text>
                      <TextInput
                        style={styles.input}
                        placeholder="e.g. another pickup"
                        placeholderTextColor={colors.muted}
                        value={endAddress}
                        onChangeText={setEndAddress}
                      />
                    </View>
                  </View>
                ) : (
                  <>
                    <Text style={styles.label}>Distance driven (mi, optional)</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="e.g. 45"
                      placeholderTextColor={colors.muted}
                      value={distance}
                      onChangeText={setDistance}
                      keyboardType="numeric"
                    />
                  </>
                )}
              </>
            )}
            <PhotoPicker photos={photos} onChange={setPhotos} compact />
            <TouchableOpacity
              style={styles.advancedToggle}
              onPress={() => setAdvancedOpen((value) => !value)}
              activeOpacity={0.7}
            >
              <Text style={styles.advancedToggleText}>
                {advancedOpen
                  ? '▾ Hide advanced (supplier, notes)'
                  : '▸ Advanced (supplier, notes)'}
              </Text>
            </TouchableOpacity>
            {advancedOpen ? (
              <>
                <Text style={styles.label}>Supplier / source (optional)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. Facebook Marketplace"
                  placeholderTextColor={colors.muted}
                  value={supplier}
                  onChangeText={setSupplier}
                />
                <Text style={styles.label}>Notes (optional)</Text>
                <TextInput
                  style={[styles.input, styles.multiline]}
                  placeholder="Anything else about this lot"
                  placeholderTextColor={colors.muted}
                  value={notes}
                  onChangeText={setNotes}
                  multiline
                />
              </>
            ) : null}
            <View style={styles.modalActions}>
              <Button title="Cancel" onPress={closeModal} />
              <Button
                title={saving ? 'Saving...' : 'Create'}
                onPress={createPurchase}
                disabled={saving}
              />
            </View>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: { paddingHorizontal: 16, paddingTop: 12, gap: 4 },
    title: { fontSize: 22, fontWeight: '700', color: colors.text },
    subtitle: { color: colors.muted, fontSize: 15 },
    voiceBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      marginHorizontal: 16,
      marginTop: 10,
      padding: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.primary,
      backgroundColor: colors.card,
    },
    voiceBannerTitle: { fontSize: 15, fontWeight: '700', color: colors.primary },
    voiceBannerArrow: { fontSize: 14, fontWeight: '700', color: colors.primary },
    actionButton: { marginTop: 6 },
    list: { paddingHorizontal: 16, paddingTop: 12 },
    item: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.card,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      marginBottom: 12,
      shadowColor: colors.shadow,
      shadowOpacity: 0.12,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 3 },
      elevation: 3,
    },
    info: { flex: 1, marginRight: 12 },
    thumb: { width: 56, height: 56, borderRadius: 8, marginRight: 12 },
    name: { fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: 2 },
    meta: { color: colors.muted, fontSize: 14 },
    notes: { color: colors.muted, fontSize: 13, fontStyle: 'italic', marginTop: 2 },
    cost: { fontSize: 16, fontWeight: '700', color: colors.primary },
    calcRow: { marginBottom: 10 },
    checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 },
    toggleRow: {
      flexDirection: 'row',
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: 'hidden',
      marginBottom: 6,
    },
    toggleOption: { flex: 1, paddingVertical: 10, alignItems: 'center', backgroundColor: colors.card },
    toggleActive: { backgroundColor: colors.primary },
    toggleText: { color: colors.muted, fontWeight: '700', fontSize: 14 },
    toggleTextActive: { color: '#fff' },
    checkbox: {
      width: 22,
      height: 22,
      borderRadius: 6,
      borderWidth: 2,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    checkboxOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    checkMark: { color: '#fff', fontWeight: '700' },
    checkLabel: { color: colors.text, flex: 1 },
    addressChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
    addressChip: {
      paddingHorizontal: 22,
      paddingVertical: 12,
      minHeight: 46,
      justifyContent: 'center',
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
      maxWidth: '100%',
    },
    addressChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    addressChipText: { color: colors.text, fontSize: 16, fontWeight: '700', maxWidth: 240 },
    addressChipTextActive: { color: '#fff' },
    message: { color: colors.muted, marginTop: 20, textAlign: 'center' },
    empty: { textAlign: 'center', marginTop: 24, marginHorizontal: 24, color: colors.muted },
    fab: {
      position: 'absolute',
      left: 20,
      bottom: 20,
      width: 60,
      height: 60,
      borderRadius: 30,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
      elevation: 6,
      shadowColor: colors.shadow,
      shadowOpacity: 0.25,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 3 },
    },
    fabIcon: { color: '#ffffff', fontSize: 32, fontWeight: '700', lineHeight: 34 },
    buttonRow: { flexDirection: 'row', justifyContent: 'center', margin: 16 },
    modalBg: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: 8 },
    modal: {
      backgroundColor: colors.card,
      borderRadius: 14,
      maxHeight: '96%',
      borderWidth: 1,
      borderColor: colors.border,
    },
    modalContent: { padding: 10 },
    modalTitle: { fontSize: 18, fontWeight: '800', color: colors.text, marginBottom: 4 },
    label: { fontWeight: '600', color: colors.text, marginBottom: 2, fontSize: 13 },
    input: {
      backgroundColor: colors.inputBg,
      borderWidth: 1,
      borderColor: colors.border,
      color: colors.text,
      paddingHorizontal: 12,
      paddingVertical: 11,
      marginBottom: 6,
      borderRadius: 10,
      fontSize: 16,
      minHeight: 46,
    },
    fieldRow: { flexDirection: 'row', gap: 10 },
    fieldHalf: { flex: 1 },
    dateInputCompact: { paddingHorizontal: 7, justifyContent: 'center' },
    totalPreview: {
      color: colors.primary,
      fontWeight: '800',
      fontSize: 14,
      marginTop: -2,
      marginBottom: 6,
    },
    fieldNarrow: { flex: 1 },
    fieldWide: { flex: 1.7 },
    toggleRowCompact: { marginBottom: 6 },
    addressChipsScroll: { marginBottom: 6, marginTop: -2 },
    addressChipsRow: { gap: 10, paddingRight: 10 },
    calcWithToggle: { flexDirection: 'row', gap: 8, marginBottom: 6 },
    toggleRowInline: { flex: 1, marginBottom: 0 },
    calcButton: {
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.primary,
      backgroundColor: colors.cardAlt,
      alignItems: 'center',
      justifyContent: 'center',
    },
    calcButtonText: { color: colors.primary, fontWeight: '700', fontSize: 14 },
    advancedToggle: { paddingVertical: 8, marginBottom: 0 },
    advancedToggleText: { color: colors.muted, fontWeight: '600', fontSize: 14 },
    multiline: { minHeight: 70, textAlignVertical: 'top' },
    modalActions: { flexDirection: 'row', justifyContent: 'space-around', marginTop: 2 },
  });
