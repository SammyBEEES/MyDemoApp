import React, { useCallback, useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  Button,
  Pressable,
  Modal,
  FlatList,
  StyleSheet,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { initDB } from '../db/init';
import { getAllBoxes, getPurchases, updateItem } from '../services/inventoryRepo';
import { Alert } from '../services/alert';
import { useTheme } from '../theme/ThemeProvider';

const CONDITIONS = ['New', 'Used', 'For parts'];

const purchaseLabel = (purchase) =>
  purchase?.name?.trim() ||
  `Purchase ${purchase?.purchaseDate ? new Date(purchase.purchaseDate).toLocaleDateString() : ''}`.trim();

export default function EditItemScreen({ route, navigation }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { item } = route.params || {};

  const [name, setName] = useState(item?.name || '');
  const [description, setDescription] = useState(item?.description || '');
  const [quantity, setQuantity] = useState(String(item?.quantity ?? 1));
  const [category, setCategory] = useState(item?.category || '');
  const [condition, setCondition] = useState(item?.condition || 'New');
  const [boxId, setBoxId] = useState(item?.boxId || null);
  const [purchaseId, setPurchaseId] = useState(item?.purchaseId || null);
  const [specifics, setSpecifics] = useState(() => ({ ...(item?.specifics || {}) }));
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');

  const [boxes, setBoxes] = useState([]);
  const [purchases, setPurchases] = useState([]);
  const [picker, setPicker] = useState(null);
  const [saving, setSaving] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        try {
          await initDB();
          const [boxData, purchaseData] = await Promise.all([getAllBoxes(), getPurchases()]);
          if (!active) return;
          setBoxes(boxData || []);
          setPurchases(purchaseData || []);
        } catch {
          // leave pickers empty
        }
      })();
      return () => {
        active = false;
      };
    }, [])
  );

  const selectedBox = boxes.find((box) => box.id === boxId) || null;
  const selectedPurchase = purchases.find((entry) => entry.id === purchaseId) || null;

  const addSpecific = () => {
    const key = newKey.trim();
    if (!key) return;
    setSpecifics((current) => ({ ...current, [key]: newValue.trim() }));
    setNewKey('');
    setNewValue('');
  };

  const save = async () => {
    if (saving) return;
    if (!name.trim()) {
      Alert.alert('Missing name', 'Give the item a name.');
      return;
    }
    const parsedQuantity = parseInt(quantity, 10);
    setSaving(true);
    try {
      await updateItem(item.id, {
        name: name.trim(),
        description: description.trim(),
        quantity: Number.isFinite(parsedQuantity) && parsedQuantity >= 0 ? parsedQuantity : item.quantity,
        category: category.trim(),
        condition,
        boxId: boxId || null,
        purchaseId: purchaseId || null,
        specifics,
      });
      navigation.goBack();
    } catch (error) {
      Alert.alert('Could not save', error.message || 'Try again.');
    } finally {
      setSaving(false);
    }
  };

  const pickerData = picker === 'box' ? boxes : purchases;

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.label}>Name</Text>
        <TextInput style={styles.input} value={name} onChangeText={setName} />

        <Text style={styles.label}>Description</Text>
        <TextInput
          style={[styles.input, styles.multiline]}
          value={description}
          onChangeText={setDescription}
          multiline
        />

        <View style={styles.row}>
          <View style={styles.half}>
            <Text style={styles.label}>Quantity</Text>
            <TextInput
              style={styles.input}
              value={quantity}
              onChangeText={setQuantity}
              keyboardType="numeric"
            />
          </View>
          <View style={styles.half}>
            <Text style={styles.label}>Category</Text>
            <TextInput style={styles.input} value={category} onChangeText={setCategory} />
          </View>
        </View>

        <Text style={styles.label}>Condition</Text>
        <View style={styles.conditions}>
          {CONDITIONS.map((option) => (
            <Pressable
              key={option}
              onPress={() => setCondition(option)}
              style={[styles.condition, condition === option && styles.conditionActive]}
            >
              <Text style={[styles.conditionText, condition === option && styles.conditionTextActive]}>
                {option}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={styles.label}>Box</Text>
        <Pressable style={styles.picker} onPress={() => setPicker('box')}>
          <Text style={selectedBox ? styles.pickerValue : styles.pickerPlaceholder}>
            {selectedBox ? selectedBox.name : 'None'}
          </Text>
          <Text style={styles.pickerHint}>Change</Text>
        </Pressable>

        <Text style={styles.label}>Purchase</Text>
        <Pressable style={styles.picker} onPress={() => setPicker('purchase')}>
          <Text style={selectedPurchase ? styles.pickerValue : styles.pickerPlaceholder}>
            {selectedPurchase ? purchaseLabel(selectedPurchase) : 'None'}
          </Text>
          <Text style={styles.pickerHint}>Change</Text>
        </Pressable>

        <Text style={styles.label}>Item specifics</Text>
        {Object.entries(specifics).map(([key, value]) => (
          <View key={key} style={styles.specificRow}>
            <Text style={styles.specificKey}>{key}</Text>
            <TextInput
              style={[styles.input, styles.specificInput]}
              value={String(value ?? '')}
              onChangeText={(text) => setSpecifics((current) => ({ ...current, [key]: text }))}
            />
            <Pressable
              onPress={() =>
                setSpecifics((current) => {
                  const next = { ...current };
                  delete next[key];
                  return next;
                })
              }
            >
              <Text style={styles.remove}>Remove</Text>
            </Pressable>
          </View>
        ))}
        <View style={styles.row}>
          <TextInput
            style={[styles.input, styles.half]}
            value={newKey}
            onChangeText={setNewKey}
            placeholder="New key"
            placeholderTextColor={colors.muted}
          />
          <TextInput
            style={[styles.input, styles.half]}
            value={newValue}
            onChangeText={setNewValue}
            placeholder="Value"
            placeholderTextColor={colors.muted}
          />
        </View>
        <Button title="Add specific" onPress={addSpecific} />
      </ScrollView>

      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 10 }]}>
        <Pressable
          style={styles.saveButton}
          onPress={save}
          disabled={saving}
          activeOpacity={0.85}
        >
          <Text style={styles.saveText}>{saving ? 'Saving...' : 'Save changes'}</Text>
        </Pressable>
      </View>

      <Modal visible={picker !== null} animationType="slide" transparent onRequestClose={() => setPicker(null)}>
        <View style={styles.modalBg}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>{picker === 'box' ? 'Choose box' : 'Choose purchase'}</Text>
            <FlatList
              data={pickerData}
              keyExtractor={(entry) => entry.id}
              ListHeaderComponent={
                <Pressable
                  style={styles.option}
                  onPress={() => {
                    if (picker === 'box') setBoxId(null);
                    else setPurchaseId(null);
                    setPicker(null);
                  }}
                >
                  <Text style={styles.optionName}>None</Text>
                </Pressable>
              }
              ListEmptyComponent={<Text style={styles.empty}>Nothing to choose.</Text>}
              renderItem={({ item: entry }) => (
                <Pressable
                  style={styles.option}
                  onPress={() => {
                    if (picker === 'box') setBoxId(entry.id);
                    else setPurchaseId(entry.id);
                    setPicker(null);
                  }}
                >
                  <Text style={styles.optionName}>
                    {picker === 'box' ? entry.name : purchaseLabel(entry)}
                  </Text>
                </Pressable>
              )}
            />
            <Button title="Cancel" onPress={() => setPicker(null)} />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    container: { padding: 16, paddingBottom: 24 },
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
    row: { flexDirection: 'row', gap: 12 },
    half: { flex: 1 },
    conditions: { flexDirection: 'row', gap: 8, marginBottom: 12 },
    condition: {
      flex: 1,
      paddingVertical: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
    },
    conditionActive: { borderColor: colors.primary, borderWidth: 2, paddingVertical: 9 },
    conditionText: { color: colors.muted, fontWeight: '600' },
    conditionTextActive: { color: colors.primary },
    picker: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      backgroundColor: colors.inputBg,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      padding: 12,
      marginBottom: 10,
    },
    pickerValue: { color: colors.text },
    pickerPlaceholder: { color: colors.muted },
    pickerHint: { color: colors.primary, fontWeight: '600' },
    specificRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    specificKey: { color: colors.muted, width: 90, fontSize: 12 },
    specificInput: { flex: 1 },
    remove: { color: '#b00020', fontWeight: '600', fontSize: 12 },
    bottomBar: {
      paddingHorizontal: 16,
      paddingTop: 10,
      backgroundColor: colors.background,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    saveButton: {
      backgroundColor: colors.primary,
      borderRadius: 12,
      paddingVertical: 20,
      alignItems: 'center',
    },
    saveText: { color: '#fff', fontWeight: '800', fontSize: 18 },
    modalBg: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: 20 },
    modal: {
      backgroundColor: colors.card,
      borderRadius: 14,
      padding: 18,
      maxHeight: '70%',
      borderWidth: 1,
      borderColor: colors.border,
    },
    modalTitle: { fontSize: 18, fontWeight: '700', color: colors.text, marginBottom: 12 },
    option: {
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    optionName: { color: colors.text, fontSize: 15 },
    empty: { color: colors.muted, textAlign: 'center', marginVertical: 12 },
  });
