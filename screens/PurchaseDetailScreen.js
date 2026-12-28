import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, FlatList, SectionList, TouchableOpacity, Image, Button, StyleSheet, Modal, TextInput, ScrollView } from 'react-native';
import { Alert } from '../services/alert';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { initDB } from '../db/init';
import {
  getPurchaseById,
  getItemsByPurchaseId,
  deletePurchase,
  getAllItems,
  addItem,
  assignItemsToPurchase,
  updatePurchase,
} from '../services/inventoryRepo';
import { getEbayListings, getEbayOrders } from '../services/ebay';
import { parseDateInput, formatDateInput, todayDateInput } from '../services/dateUtils';
import PhotoPicker from '../components/PhotoPicker';
import { uploadPhotoList, deletePhotoList } from '../services/imageStorage';
import { useTheme } from '../theme/ThemeProvider';
import DateField from '../components/DateField';
import FacebookThreadModal from '../components/FacebookThreadModal';

const purchaseLabel = (purchase) =>
  purchase?.name?.trim() ||
  `Purchase ${purchase?.purchaseDate ? new Date(purchase.purchaseDate).toLocaleDateString() : ''}`.trim();

const formatCurrency = (value) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(value || 0);

const formatEbayPrice = (price, currency) => {
  const amount = Number(price);
  if (!Number.isFinite(amount)) return '';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
    }).format(amount);
  } catch {
    return formatCurrency(amount);
  }
};

const shortDate = (value) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString();
};

const formatDate = (value) => shortDate(value) || '-';

const buildEbayCandidates = (allItems, listings, orders) => {
  // If an eBay item already exists in inventory, the inventory row is the
  // candidate (and only when it belongs to no purchase). This avoids showing
  // the same item twice.
  const claimed = new Set(
    (allItems || []).filter((item) => item.ebayItemId).map((item) => String(item.ebayItemId))
  );
  const candidates = [];

  for (const listing of listings || []) {
    if (!listing.itemId) continue;
    const id = String(listing.itemId);
    if (claimed.has(id)) continue;
    claimed.add(id);
    candidates.push({
      key: `listing:${id}`,
      type: 'listing',
      ebayItemId: id,
      sku: listing.sku || null,
      name: listing.title || `eBay item ${id}`,
      quantity: listing.quantity ?? 1,
      picture: listing.picture || null,
      description: `Imported from eBay active listing${listing.sku ? ` • SKU ${listing.sku}` : ''}`,
      detail: [
        `Qty ${listing.quantity ?? 1}`,
        listing.sku ? `SKU ${listing.sku}` : null,
        formatEbayPrice(listing.price, listing.currency) || null,
        'Active listing',
      ]
        .filter(Boolean)
        .join(' • '),
    });
  }

  // Combine multiple order lines for the same eBay item into one row so the
  // picker never offers duplicates.
  const ordersByItem = new Map();
  for (const order of orders || []) {
    if (!order.itemId) continue;
    const id = String(order.itemId);
    const existing = ordersByItem.get(id);
    if (existing) {
      existing.quantity += Number(order.quantity) || 0;
    } else {
      ordersByItem.set(id, { ...order, quantity: Number(order.quantity) || 1 });
    }
  }

  for (const [id, order] of ordersByItem) {
    if (claimed.has(id)) continue;
    claimed.add(id);
    const price = formatEbayPrice(order.price, order.currency);
    const sold = shortDate(order.createdDate);
    candidates.push({
      key: `order:${id}`,
      type: 'order',
      ebayItemId: id,
      sku: order.sku || null,
      orderId: order.orderId || null,
      name: order.title || `eBay item ${id}`,
      quantity: order.quantity || 1,
      picture: order.picture || null,
      description: [
        'Sold on eBay',
        order.orderId ? `Order ${order.orderId}` : null,
        sold || null,
        price || null,
      ]
        .filter(Boolean)
        .join(' • '),
      detail: [
        order.orderId ? `Order ${order.orderId}` : null,
        sold || null,
        price || null,
        `Qty ${order.quantity || 1}`,
      ]
        .filter(Boolean)
        .join(' • '),
    });
  }

  return candidates;
};

const DetailRow = ({ label, value, styles }) => (
  <View style={styles.row}>
    <Text style={styles.rowLabel}>{label}</Text>
    <Text style={styles.rowValue}>{value}</Text>
  </View>
);

export default function PurchaseDetailScreen({ route, navigation }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { purchase: initialPurchase } = route.params || {};
  const purchaseId = initialPurchase?.id;
  const [purchase, setPurchase] = useState(initialPurchase || null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [localCandidates, setLocalCandidates] = useState([]);
  const [ebayCandidates, setEbayCandidates] = useState([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [ebayLoading, setEbayLoading] = useState(false);
  const [ebayStatus, setEbayStatus] = useState('');
  const [selectedKeys, setSelectedKeys] = useState([]);
  const [search, setSearch] = useState('');
  const [assigning, setAssigning] = useState(false);
  const [editVisible, setEditVisible] = useState(false);
  const [editName, setEditName] = useState('');
  const [editCost, setEditCost] = useState('');
  const [editQuantity, setEditQuantity] = useState('');
  const [editDistance, setEditDistance] = useState('');
  const [editShipped, setEditShipped] = useState(false);
  const [editAdvancedOpen, setEditAdvancedOpen] = useState(false);
  const [editShipping, setEditShipping] = useState('');
  const [editTracking, setEditTracking] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editSupplier, setEditSupplier] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editPhotos, setEditPhotos] = useState([]);
  const [savingEdit, setSavingEdit] = useState(false);
  const [threadVisible, setThreadVisible] = useState(false);

  const load = useCallback(async () => {
    if (!purchaseId) return;
    try {
      await initDB();
      const [freshPurchase, purchaseItems] = await Promise.all([
        getPurchaseById(purchaseId),
        getItemsByPurchaseId(purchaseId),
      ]);
      setPurchase(freshPurchase || initialPurchase || null);
      setItems(purchaseItems || []);
    } catch (e) {
      console.log(e);
    } finally {
      setLoading(false);
    }
  }, [purchaseId, initialPurchase]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  if (!purchaseId) {
    return (
      <View style={styles.container}>
        <Text style={styles.empty}>No purchase</Text>
      </View>
    );
  }

  const confirmDelete = () => {
    Alert.alert(
      'Delete purchase?',
      'The items will stay in your inventory but will no longer be grouped under this purchase.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deletePurchase(purchaseId);
              await deletePhotoList(Array.isArray(purchase?.photoUris) ? purchase.photoUris : []);
              navigation.goBack();
            } catch {
              Alert.alert('Error', 'Failed to delete purchase');
            }
          },
        },
      ]
    );
  };

  const openEdit = () => {
    setEditName(purchase?.name || '');
    const shippedPurchase = Boolean(purchase?.shipped);
    const storedShipping = Number(purchase?.shippingCost) || 0;
    const storedTotal = Number(purchase?.cost) || 0;
    // Stored cost is all-in; edit shows the item price with shipping separate.
    const itemPrice = shippedPurchase && storedShipping > 0
      ? Math.max(0, Number((storedTotal - storedShipping).toFixed(2)))
      : storedTotal;
    setEditCost(purchase?.cost != null || purchase?.cost === 0 ? String(itemPrice) : '');
    setEditQuantity(purchase?.quantity != null ? String(purchase.quantity) : '');
    setEditDistance(purchase?.distanceDriven != null ? String(purchase.distanceDriven) : '');
    setEditShipped(shippedPurchase);
    setEditAdvancedOpen(false);
    setEditShipping(purchase?.shippingCost != null ? String(purchase.shippingCost) : '');
    setEditTracking(purchase?.trackingNumber || '');
    setEditDate(formatDateInput(purchase?.purchaseDate) || todayDateInput());
    setEditSupplier(purchase?.supplier || '');
    setEditNotes(purchase?.notes || '');
    setEditPhotos(Array.isArray(purchase?.photoUris) ? purchase.photoUris : []);
    setEditVisible(true);
  };

  const saveEdit = async () => {
    const parsedCost = editCost.trim() ? parseFloat(editCost) : 0;
    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      Alert.alert('Invalid cost', 'Enter the total paid as a number.');
      return;
    }
    const parsedLotQuantity = editQuantity.trim() ? Number(editQuantity) : null;
    if (
      parsedLotQuantity !== null &&
      (!Number.isInteger(parsedLotQuantity) || parsedLotQuantity < 0)
    ) {
      Alert.alert('Invalid quantity', 'Enter the number of items in the lot as a whole number.');
      return;
    }
    const parsedDistance = !editShipped && editDistance.trim() ? parseFloat(editDistance) : null;
    if (parsedDistance !== null && (!Number.isFinite(parsedDistance) || parsedDistance < 0)) {
      Alert.alert('Invalid distance', 'Enter the distance driven as a number.');
      return;
    }
    const parsedShipping = editShipped && editShipping.trim() ? parseFloat(editShipping) : null;
    if (parsedShipping !== null && (!Number.isFinite(parsedShipping) || parsedShipping < 0)) {
      Alert.alert('Invalid shipping', 'Enter what you paid for shipping as a number.');
      return;
    }
    const totalCost = parsedCost + (editShipped ? parsedShipping || 0 : 0);
    const timestamp = parseDateInput(editDate);
    if (editDate.trim() && timestamp === null) {
      Alert.alert('Invalid date', 'Enter the purchase date as YYYY-MM-DD.');
      return;
    }
    setSavingEdit(true);
    let newlyUploaded = [];
    try {
      await initDB();
      const { uris, newlyUploaded: newUploads } = await uploadPhotoList(editPhotos, 'purchases');
      newlyUploaded = newUploads;
      await updatePurchase(purchaseId, {
        name: editName.trim(),
        cost: totalCost,
        quantity: parsedLotQuantity,
        distanceDriven: parsedDistance,
        shipped: editShipped ? 1 : 0,
        shippingCost: parsedShipping,
        trackingNumber: editShipped ? editTracking.trim() || null : null,
        purchaseDate: timestamp,
        supplier: editSupplier.trim() || null,
        notes: editNotes.trim() || null,
        photoUris: uris,
      });
      const originalPhotos = Array.isArray(purchase?.photoUris) ? purchase.photoUris : [];
      const removed = originalPhotos.filter((uri) => !uris.includes(uri));
      await deletePhotoList(removed);
      setEditVisible(false);
      await load();
    } catch {
      if (newlyUploaded.length > 0) await deletePhotoList(newlyUploaded);
      Alert.alert('Error', 'Failed to update purchase');
    } finally {
      setSavingEdit(false);
    }
  };

  const openPicker = async () => {
    setPickerVisible(true);
    setPickerLoading(true);
    setEbayLoading(false);
    setEbayStatus('');
    setSearch('');
    setSelectedKeys([]);
    setLocalCandidates([]);
    setEbayCandidates([]);

    let allItems = [];
    try {
      await initDB();
      allItems = (await getAllItems()) || [];
    } catch {
      setPickerLoading(false);
      setEbayStatus('Could not load inventory items.');
      return;
    }

    const unassignedRows = allItems
      .filter((item) => !item.purchaseId)
      .map((item) => ({
        key: `local:${item.id}`,
        type: 'local',
        localId: item.id,
        ebayItemId: item.ebayItemId ? String(item.ebayItemId) : null,
        name: item.name,
        quantity: item.quantity,
        picture: item.imageUri || null,
        detail: [
          `Qty ${item.quantity}`,
          item.category || null,
          item.barcode ? `Barcode ${item.barcode}` : null,
        ]
          .filter(Boolean)
          .join(' • '),
      }));
    setLocalCandidates(unassignedRows);
    setPickerLoading(false);

    setEbayLoading(true);
    const [listingsResult, ordersResult] = await Promise.allSettled([
      getEbayListings(),
      getEbayOrders(),
    ]);
    const listings =
      listingsResult.status === 'fulfilled' ? listingsResult.value?.listings || [] : [];
    const orders = ordersResult.status === 'fulfilled' ? ordersResult.value?.orders || [] : [];
    setEbayCandidates(buildEbayCandidates(allItems, listings, orders));

    const failures = [];
    if (listingsResult.status === 'rejected') failures.push('active listings');
    if (ordersResult.status === 'rejected') failures.push("this year's orders");
    if (failures.length > 0) {
      setEbayStatus(
        `Could not load eBay ${failures.join(' and ')}. ${
          failures.length === 2
            ? 'Check that the eBay proxy is running.'
            : 'The other eBay items are still available.'
        }`
      );
    }
    setEbayLoading(false);
  };

  const closePicker = () => {
    setPickerVisible(false);
    setSelectedKeys([]);
    setSearch('');
  };

  const toggleSelected = (key) => {
    setSelectedKeys((current) =>
      current.includes(key) ? current.filter((itemKey) => itemKey !== key) : [...current, key]
    );
  };

  const assignSelected = async () => {
    if (selectedKeys.length === 0) return;
    setAssigning(true);
    try {
      await initDB();
      const allCandidates = [...localCandidates, ...ebayCandidates];
      const selected = selectedKeys
        .map((key) => allCandidates.find((candidate) => candidate.key === key))
        .filter(Boolean);

      const localIds = selected.filter((candidate) => candidate.type === 'local').map((c) => c.localId);
      if (localIds.length > 0) {
        await assignItemsToPurchase(localIds, purchaseId);
      }

      const ebayPicks = selected.filter((candidate) => candidate.type !== 'local');
      if (ebayPicks.length > 0) {
        const freshItems = (await getAllItems()) || [];
        const byEbayId = new Map(
          freshItems.filter((item) => item.ebayItemId).map((item) => [String(item.ebayItemId), item])
        );
        const matchIds = [];

        for (const pick of ebayPicks) {
          const match = byEbayId.get(String(pick.ebayItemId));
          if (match) {
            if (!match.purchaseId) matchIds.push(match.id);
            continue;
          }
          const newId = await addItem({
            purchaseId,
            name: pick.name,
            description: pick.description || '',
            quantity: pick.quantity || 1,
            category: 'eBay',
            imageUri: pick.picture,
            ebayItemId: pick.ebayItemId,
            ebaySku: pick.sku,
          });
          byEbayId.set(String(pick.ebayItemId), { id: newId, purchaseId });
        }

        if (matchIds.length > 0) {
          await assignItemsToPurchase(matchIds, purchaseId);
        }
      }

      closePicker();
      await load();
    } catch {
      Alert.alert('Error', 'Failed to add items to this purchase');
    } finally {
      setAssigning(false);
    }
  };

  const renderItem = ({ item }) => (
    <TouchableOpacity
      style={styles.item}
      activeOpacity={0.75}
      onPress={() => navigation.navigate('ItemDetail', { item })}
    >
      {item.imageUri ? (
        <Image source={{ uri: item.imageUri }} style={styles.thumb} />
      ) : (
        <View style={styles.thumbPlaceholder} />
      )}
      <View style={styles.itemInfo}>
        <Text style={styles.itemName}>{item.name}</Text>
        <Text style={styles.itemMeta}>
          Qty: {item.quantity}
          {item.category ? ` • ${item.category}` : ''}
        </Text>
      </View>
    </TouchableOpacity>
  );

  const searchText = search.trim().toLowerCase();
  const matchesSearch = (candidate) => {
    if (!searchText) return true;
    return [candidate.name, candidate.detail, candidate.ebayItemId, candidate.sku, candidate.orderId]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(searchText);
  };
  const sections = [
    {
      key: 'local',
      title: 'Inventory items',
      data: localCandidates.filter(matchesSearch),
    },
    {
      key: 'listings',
      title: 'Active eBay listings',
      data: ebayCandidates.filter((c) => c.type === 'listing').filter(matchesSearch),
    },
    {
      key: 'orders',
      title: 'eBay orders this year',
      data: ebayCandidates.filter((c) => c.type === 'order').filter(matchesSearch),
    },
  ].filter((section) => section.data.length > 0);

  const renderPickItem = ({ item }) => {
    const selected = selectedKeys.includes(item.key);
    return (
      <TouchableOpacity
        style={[styles.pickItem, selected && styles.pickItemSelected]}
        activeOpacity={0.75}
        onPress={() => toggleSelected(item.key)}
      >
        <View style={[styles.checkbox, selected && styles.checkboxChecked]}>
          {selected ? <Text style={styles.checkmark}>✓</Text> : null}
        </View>
        {item.picture ? (
          <Image source={{ uri: item.picture }} style={styles.thumb} />
        ) : (
          <View style={styles.thumbPlaceholder} />
        )}
        <View style={styles.itemInfo}>
          <Text style={styles.itemName}>{item.name}</Text>
          <Text style={styles.itemMeta}>{item.detail}</Text>
        </View>
      </TouchableOpacity>
    );
  };

  const header = (
    <View>
      <Text style={styles.title}>{purchaseLabel(purchase)}</Text>
      <Text style={styles.total}>{formatCurrency(purchase?.cost)}</Text>
      <Text style={styles.totalLabel}>total paid for this lot</Text>

      {purchase?.photoUris?.length ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.photoStrip}
          contentContainerStyle={styles.photoStripContent}
        >
          {purchase.photoUris.map((uri, index) => (
            <Image key={`${uri}-${index}`} source={{ uri }} style={styles.photo} />
          ))}
        </ScrollView>
      ) : null}

      <View style={styles.card}>
        <DetailRow label="Date purchased" value={formatDate(purchase?.purchaseDate)} styles={styles} />
        <DetailRow
          label="How you got it"
          value={purchase?.shipped ? 'Shipped' : 'Picked up'}
          styles={styles}
        />
        {purchase?.shipped ? (
          <>
            {purchase?.shippingCost != null ? (
              <DetailRow
                label="Shipping paid"
                value={formatCurrency(purchase.shippingCost)}
                styles={styles}
              />
            ) : null}
            {purchase?.trackingNumber ? (
              <DetailRow
                label="Tracking"
                value={purchase.trackingNumber}
                styles={styles}
              />
            ) : null}
          </>
        ) : (
          <DetailRow
            label="Distance driven"
            value={purchase?.distanceDriven ? `${purchase.distanceDriven} mi` : '-'}
            styles={styles}
          />
        )}
        <DetailRow label="Supplier" value={purchase?.supplier || '-'} styles={styles} />
        <DetailRow
          label="Items in lot"
          value={purchase?.quantity != null ? String(purchase.quantity) : '-'}
          styles={styles}
        />
        <DetailRow
          label="Added"
          value={`${purchase?.itemCount ?? items.length} item(s) / ${purchase?.totalUnits ?? 0} unit(s)`}
          styles={styles}
        />
        {purchase?.notes ? (
          <View style={styles.notesBlock}>
            <Text style={styles.rowLabel}>Notes</Text>
            <Text style={styles.notesText}>{purchase.notes}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.addButtons}>
        <Button
          title="Add New Item"
          onPress={() => navigation.navigate('AddItem', { purchaseId })}
        />
        <Button title="Add Existing Items" onPress={openPicker} />
        <Button title="Edit Purchase" onPress={openEdit} />
        {purchase?.facebookThread ? (
          <TouchableOpacity
            style={styles.threadButton}
            activeOpacity={0.75}
            onPress={() => setThreadVisible(true)}
          >
            <Text style={styles.threadButtonText}>View Facebook conversation</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <Text style={styles.sectionTitle}>Items in this purchase</Text>
      {loading ? <Text style={styles.message}>Loading...</Text> : null}
    </View>
  );

  const footer = items.length === 0 && loading ? null : (
    <View style={styles.footer}>
      <Button title="Delete Purchase" color="#b00020" onPress={confirmDelete} />
    </View>
  );

  return (
    <>
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        ListEmptyComponent={
          loading ? null : (
            <Text style={styles.empty}>
              No items in this lot yet. Add items as you unpack or catalog them.
            </Text>
          )
        }
        contentContainerStyle={[styles.container, { paddingBottom: insets.bottom + 32 }]}
      />

      <Modal
        visible={pickerVisible}
        animationType="slide"
        transparent
        onRequestClose={closePicker}
      >
        <View style={styles.modalBg}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>Add Existing Items</Text>
            <Text style={styles.modalHint}>
              Inventory items, active eBay listings, and sold orders from this year that are
              not yet grouped under a purchase.
            </Text>
            <TextInput
              style={styles.input}
              placeholder="Search items, SKUs, or order numbers"
              placeholderTextColor={colors.muted}
              value={search}
              onChangeText={setSearch}
            />
            {ebayLoading ? (
              <Text style={styles.ebayStatus}>Loading eBay listings and orders...</Text>
            ) : null}
            {ebayStatus ? <Text style={styles.ebayError}>{ebayStatus}</Text> : null}
            <Text style={styles.selectedCount}>{selectedKeys.length} selected</Text>
            <SectionList
              sections={sections}
              keyExtractor={(item) => item.key}
              renderItem={renderPickItem}
              renderSectionHeader={({ section }) => (
                <Text style={styles.sectionHeader}>{section.title}</Text>
              )}
              stickySectionHeadersEnabled={false}
              style={styles.pickList}
              ListEmptyComponent={
                <Text style={styles.empty}>
                  {pickerLoading || ebayLoading
                    ? 'Loading...'
                    : searchText
                      ? 'No items match your search.'
                      : 'No existing items found.'}
                </Text>
              }
            />
            <View style={styles.modalActions}>
              <Button title="Cancel" onPress={closePicker} />
              <Button
                title={
                  assigning
                    ? 'Adding...'
                    : `Add Selected${selectedKeys.length ? ` (${selectedKeys.length})` : ''}`
                }
                onPress={assignSelected}
                disabled={assigning || selectedKeys.length === 0}
              />
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={editVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setEditVisible(false)}
      >
        <View style={styles.modalBg}>
          <ScrollView
            style={styles.modal}
            contentContainerStyle={styles.modalContent}
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.modalTitle}>Edit Purchase</Text>
            <Text style={styles.formLabel}>Name (optional)</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Storage unit lot"
              placeholderTextColor={colors.muted}
              value={editName}
              onChangeText={setEditName}
            />
            <View style={styles.fieldRow}>
              <View style={styles.fieldHalf}>
                <Text style={styles.formLabel}>{editShipped ? 'Item price' : 'Total paid'}</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. 250"
                  placeholderTextColor={colors.muted}
                  value={editCost}
                  onChangeText={setEditCost}
                  keyboardType="numeric"
                />
              </View>
              <View style={styles.fieldHalf}>
                <Text style={styles.formLabel}>Qty</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. 40"
                  placeholderTextColor={colors.muted}
                  value={editQuantity}
                  onChangeText={setEditQuantity}
                  keyboardType="numeric"
                />
              </View>
              <View style={styles.fieldHalf}>
                <Text style={styles.formLabel}>Date</Text>
                <DateField
                  style={[styles.input, styles.dateInputCompact]}
                  textStyle={{ color: colors.text, fontSize: 14 }}
                  value={editDate}
                  onChange={setEditDate}
                  placeholder="Date"
                  hideIcon
                />
              </View>
            </View>
            {editShipped ? (
              <Text style={styles.totalPreview}>
                Total cost: {formatCurrency((parseFloat(editCost) || 0) + (parseFloat(editShipping) || 0))}
              </Text>
            ) : null}
            <Text style={styles.formLabel}>How you got it</Text>
            <View style={[styles.toggleRow, styles.toggleRowCompact]}>
              {[
                { key: false, label: 'Picked up' },
                { key: true, label: 'Shipped' },
              ].map((option) => (
                <TouchableOpacity
                  key={String(option.key)}
                  style={[styles.toggleOption, editShipped === option.key && styles.toggleActive]}
                  onPress={() => setEditShipped(option.key)}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[
                      styles.toggleText,
                      editShipped === option.key && styles.toggleTextActive,
                    ]}
                  >
                    {option.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            {editShipped ? (
              <View style={styles.fieldRow}>
                <View style={styles.fieldNarrow}>
                  <Text style={styles.formLabel}>Shipping paid</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="e.g. 12"
                    placeholderTextColor={colors.muted}
                    value={editShipping}
                    onChangeText={setEditShipping}
                    keyboardType="numeric"
                  />
                </View>
                <View style={styles.fieldWide}>
                  <Text style={styles.formLabel}>Tracking (optional)</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Tracking number"
                    placeholderTextColor={colors.muted}
                    value={editTracking}
                    onChangeText={setEditTracking}
                    autoCapitalize="characters"
                  />
                </View>
              </View>
            ) : (
              <>
                <Text style={styles.formLabel}>Distance driven (mi, optional)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. 45"
                  placeholderTextColor={colors.muted}
                  value={editDistance}
                  onChangeText={setEditDistance}
                  keyboardType="numeric"
                />
              </>
            )}
            <PhotoPicker photos={editPhotos} onChange={setEditPhotos} compact />
            <TouchableOpacity
              style={styles.advancedToggle}
              onPress={() => setEditAdvancedOpen((value) => !value)}
              activeOpacity={0.7}
            >
              <Text style={styles.advancedToggleText}>
                {editAdvancedOpen
                  ? '▾ Hide advanced (supplier, notes)'
                  : '▸ Advanced (supplier, notes)'}
              </Text>
            </TouchableOpacity>
            {editAdvancedOpen ? (
              <>
                <Text style={styles.formLabel}>Supplier / source (optional)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. Facebook Marketplace"
                  placeholderTextColor={colors.muted}
                  value={editSupplier}
                  onChangeText={setEditSupplier}
                />
                <Text style={styles.formLabel}>Notes (optional)</Text>
                <TextInput
                  style={[styles.input, styles.formMultiline]}
                  placeholder="Anything else about this lot"
                  placeholderTextColor={colors.muted}
                  value={editNotes}
                  onChangeText={setEditNotes}
                  multiline
                />
              </>
            ) : null}
            <View style={styles.modalActions}>
              <Button title="Cancel" onPress={() => setEditVisible(false)} />
              <Button
                title={savingEdit ? 'Saving...' : 'Save Changes'}
                onPress={saveEdit}
                disabled={savingEdit}
              />
            </View>
          </ScrollView>
        </View>
      </Modal>

      <FacebookThreadModal
        visible={threadVisible}
        thread={purchase?.facebookThread}
        title={purchaseLabel(purchase)}
        onClose={() => setThreadVisible(false)}
      />
    </>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    container: { padding: 16, backgroundColor: colors.background, flexGrow: 1 },
    title: { fontSize: 24, fontWeight: '700', color: colors.text },
    total: { fontSize: 28, fontWeight: '700', color: colors.primary, marginTop: 8 },
    totalLabel: { color: colors.muted, marginBottom: 12 },
    photoStrip: { marginBottom: 12 },
    photoStripContent: { paddingRight: 8 },
    photo: {
      width: 140,
      height: 140,
      borderRadius: 10,
      marginRight: 10,
      backgroundColor: colors.thumb,
    },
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
    threadButton: {
      borderWidth: 1,
      borderColor: colors.primary,
      borderRadius: 8,
      paddingVertical: 10,
      alignItems: 'center',
      marginTop: 4,
    },
    threadButtonText: { color: colors.primary, fontWeight: '700', fontSize: 15 },
    notesBlock: { paddingVertical: 10 },
    notesText: { color: colors.text, marginTop: 4 },
    addButtons: { gap: 8, marginBottom: 16 },
    sectionTitle: { fontSize: 18, fontWeight: '700', color: colors.text, marginBottom: 8 },
    item: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.card,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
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
    itemInfo: { flex: 1 },
    itemName: { fontSize: 16, fontWeight: '700', color: colors.text },
    itemMeta: { color: colors.muted, marginTop: 2 },
    message: { color: colors.muted, marginTop: 12 },
    empty: { color: colors.muted, marginTop: 12, marginBottom: 12 },
    footer: { marginTop: 8 },
    modalBg: {
      flex: 1,
      backgroundColor: colors.overlay,
      paddingTop: 16,
      paddingHorizontal: 10,
      paddingBottom: 8,
    },
    modal: {
      flex: 1,
      backgroundColor: colors.card,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 12,
    },
    modalTitle: { fontSize: 18, fontWeight: '800', color: colors.text, marginBottom: 4 },
    modalHint: { color: colors.muted, marginBottom: 10 },
    modalContent: { paddingBottom: 8 },
    formLabel: { fontWeight: '600', color: colors.text, marginBottom: 2, fontSize: 13 },
    formMultiline: { minHeight: 60, textAlignVertical: 'top' },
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
    advancedToggle: { paddingVertical: 8, marginBottom: 0 },
    advancedToggleText: { color: colors.muted, fontWeight: '600', fontSize: 14 },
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
    ebayStatus: { color: colors.muted, marginBottom: 6 },
    ebayError: { color: '#b00020', marginBottom: 6 },
    selectedCount: { color: colors.muted, marginBottom: 6 },
    pickList: { flex: 1 },
    sectionHeader: {
      color: colors.text,
      fontWeight: '700',
      fontSize: 16,
      marginTop: 8,
      marginBottom: 6,
    },
    pickItem: {
      flexDirection: 'row',
      alignItems: 'center',
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      padding: 10,
      marginBottom: 8,
      backgroundColor: colors.cardAlt,
    },
    pickItemSelected: { borderColor: colors.primary, backgroundColor: colors.inputBg },
    checkbox: {
      width: 24,
      height: 24,
      borderRadius: 6,
      borderWidth: 2,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 10,
    },
    checkboxChecked: { borderColor: colors.primary, backgroundColor: colors.primary },
    checkmark: { color: colors.primaryText, fontWeight: '700', fontSize: 14 },
    modalActions: { flexDirection: 'row', justifyContent: 'space-around', marginTop: 10 },
    toggleRow: {
      flexDirection: 'row',
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: 'hidden',
      marginBottom: 10,
    },
    toggleOption: { flex: 1, paddingVertical: 10, alignItems: 'center', backgroundColor: colors.card },
    toggleActive: { backgroundColor: colors.primary },
    toggleText: { color: colors.muted, fontWeight: '700', fontSize: 14 },
    toggleTextActive: { color: '#fff' },
  });
