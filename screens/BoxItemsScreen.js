import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, Pressable, Image, Button, StyleSheet, Modal, TextInput } from 'react-native';
import { Alert } from '../services/alert';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { initDB } from '../db/init';
import { getItemsByBoxId, getAllBoxes, moveAllItemsFromBox, getPurchases, updateBox, setBoxFacebookListed } from '../services/inventoryRepo';
import { useTheme } from '../theme/ThemeProvider';

export default function BoxItemsScreen({ route, navigation }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { box } = route.params || {};
  const [currentBox, setCurrentBox] = useState(box || null);
  const [editVisible, setEditVisible] = useState(false);
  const [editName, setEditName] = useState(box?.name || '');
  const [editDescription, setEditDescription] = useState(box?.description || '');
  const [savingBox, setSavingBox] = useState(false);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalVisible, setModalVisible] = useState(false);
  const [boxes, setBoxes] = useState([]);
  const [purchases, setPurchases] = useState([]);
  const boxId = box?.id;

  const load = useCallback(async () => {
    try {
      await initDB();
      if (boxId) {
        const data = await getItemsByBoxId(boxId);
        setItems(data || []);
      }
      const [allBoxes, purchaseData] = await Promise.all([getAllBoxes(), getPurchases()]);
      setBoxes((allBoxes || []).filter((b) => b.id !== boxId));
      setPurchases(purchaseData || []);
      const fresh = (allBoxes || []).find((b) => b.id === boxId);
      if (fresh) setCurrentBox(fresh);
    } catch (e) {
      console.log(e);
    } finally {
      setLoading(false);
    }
  }, [boxId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const openEdit = () => {
    setEditName(currentBox?.name || '');
    setEditDescription(currentBox?.description || '');
    setEditVisible(true);
  };

  const saveBox = async () => {
    if (savingBox) return;
    if (!editName.trim()) {
      Alert.alert('Name required', 'Give the box a name.');
      return;
    }
    setSavingBox(true);
    try {
      const updated = await updateBox(boxId, {
        name: editName.trim(),
        description: editDescription.trim(),
      });
      setCurrentBox((current) => ({ ...current, ...updated }));
      setEditVisible(false);
    } catch (error) {
      Alert.alert('Could not save', error.message || 'Try again.');
    } finally {
      setSavingBox(false);
    }
  };

  const listedCount = items.filter((item) => item.facebookListed).length;
  const allListed = items.length > 0 && listedCount === items.length;

  const toggleFacebook = async () => {
    try {
      await setBoxFacebookListed(boxId, !allListed);
      await load();
    } catch (error) {
      Alert.alert('Could not update', error.message || 'Try again.');
    }
  };

  const moveAll = async (targetBox) => {
    try {
      await moveAllItemsFromBox(boxId, targetBox.id);
      setModalVisible(false);
      Alert.alert('Moved', `All items moved to ${targetBox.name}`);
      navigation.goBack();
    } catch {
      Alert.alert('Error', 'Failed to move items');
    }
  };

  const purchaseById = useMemo(
    () => Object.fromEntries((purchases || []).map((p) => [p.id, p])),
    [purchases]
  );

  const lotLabel = (item) => {
    const purchase = purchaseById[item.purchaseId];
    if (!purchase) return null;
    return (
      purchase.name?.trim() ||
      `Lot ${purchase.purchaseDate ? new Date(purchase.purchaseDate).toLocaleDateString() : 'undated'}`
    );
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
      <View style={styles.info}>
        <Text style={styles.name}>{item.name}</Text>
        <Text style={styles.meta}>Qty: {item.quantity}</Text>
        {lotLabel(item) ? <Text style={styles.lot}>{lotLabel(item)}</Text> : null}
        {item.facebookListed ? <Text style={styles.fbBadge}>Listed on Facebook</Text> : null}
      </View>
    </TouchableOpacity>
  );

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        {currentBox?.description ? (
          <Text style={styles.description}>{currentBox.description}</Text>
        ) : null}
        <View style={styles.actions}>
          <View style={styles.actionButton}>
            <Button title="Edit Box" onPress={openEdit} />
          </View>
        </View>
        {items.length > 0 ? (
          <View style={styles.actions}>
            <View style={styles.actionButton}>
              <Button title="Move all items" onPress={() => setModalVisible(true)} />
            </View>
            <View style={styles.actionButton}>
              <Button
                title={allListed ? 'Undo Facebook listing' : 'Facebook listed'}
                onPress={toggleFacebook}
              />
            </View>
          </View>
        ) : null}
      </View>
      {loading ? (
        <Text style={styles.message}>Loading...</Text>
      ) : items.length === 0 ? (
        <Text style={styles.empty}>No items in this box yet.</Text>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={[styles.list, { paddingBottom: 24 }]}
        />
      )}

      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 10 }]}>
        <Pressable
          style={styles.addButton}
          onPress={() => navigation.navigate('AddItem', { boxId: boxId })}
          activeOpacity={0.85}
        >
          <Text style={styles.addButtonText}>Add item</Text>
        </Pressable>
      </View>

      <Modal
        visible={editVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setEditVisible(false)}
      >
        <View style={styles.modalBg}>
          <View style={styles.modal}>
            <Text style={styles.title}>Edit box</Text>
            <Text style={styles.label}>Name</Text>
            <TextInput
              style={styles.input}
              value={editName}
              onChangeText={setEditName}
              placeholder="Box name"
              placeholderTextColor={colors.muted}
            />
            <Text style={styles.label}>Description</Text>
            <TextInput
              style={[styles.input, styles.descriptionInput]}
              value={editDescription}
              onChangeText={setEditDescription}
              placeholder="What's in this box?"
              placeholderTextColor={colors.muted}
              multiline
            />
            <Button
              title={savingBox ? 'Saving...' : 'Save'}
              onPress={saveBox}
              disabled={savingBox}
            />
            <View style={styles.modalSpacer} />
            <Button title="Cancel" onPress={() => setEditVisible(false)} />
          </View>
        </View>
      </Modal>

      <Modal visible={modalVisible} animationType="slide" transparent onRequestClose={() => setModalVisible(false)}>
        <View style={styles.modalBg}>
          <View style={styles.modal}>
            <Text style={styles.title}>Move all items to</Text>
            {boxes.length === 0 ? (
              <Text style={styles.empty}>No other boxes. Create one first.</Text>
            ) : (
              <FlatList
                data={boxes}
                keyExtractor={(item) => item.id}
                renderItem={({ item }) => (
                  <TouchableOpacity
                    style={styles.boxItem}
                    activeOpacity={0.75}
                    onPress={() => moveAll(item)}
                  >
                    <Text style={styles.name}>{item.name}</Text>
                  </TouchableOpacity>
                )}
              />
            )}
            <Button title="Cancel" onPress={() => setModalVisible(false)} />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: { paddingHorizontal: 16, paddingTop: 12, gap: 10 },
    actions: { flexDirection: 'row', gap: 10 },
    bottomBar: {
      paddingHorizontal: 16,
      paddingTop: 10,
      backgroundColor: colors.background,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    addButton: {
      backgroundColor: colors.primary,
      borderRadius: 12,
      paddingVertical: 20,
      alignItems: 'center',
    },
    addButtonText: { color: '#fff', fontWeight: '800', fontSize: 18 },
    description: { color: colors.muted, fontSize: 14 },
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
    descriptionInput: { minHeight: 72, textAlignVertical: 'top' },
    modalSpacer: { height: 10 },
    actionButton: { flex: 1 },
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
    thumb: { width: 104, height: 104, borderRadius: 10, marginRight: 12 },
    thumbPlaceholder: {
      width: 104,
      height: 104,
      borderRadius: 10,
      marginRight: 12,
      backgroundColor: colors.thumb,
    },
    info: { flex: 1 },
    name: { fontSize: 16, fontWeight: '700', color: colors.text },
    meta: { color: colors.muted, marginTop: 2 },
    fbBadge: {
      alignSelf: 'flex-start',
      marginTop: 6,
      color: colors.success,
      fontWeight: '700',
      fontSize: 12,
    },
    message: { color: colors.muted, marginTop: 20, textAlign: 'center' },
    empty: { textAlign: 'center', marginTop: 24, marginHorizontal: 24, color: colors.muted },
    modalBg: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: 20 },
    modal: {
      backgroundColor: colors.card,
      borderRadius: 14,
      padding: 18,
      maxHeight: '60%',
      borderWidth: 1,
      borderColor: colors.border,
    },
    title: { fontSize: 20, fontWeight: '700', color: colors.text, marginBottom: 12 },
    boxItem: {
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      marginBottom: 8,
      backgroundColor: colors.cardAlt,
    },
  });
