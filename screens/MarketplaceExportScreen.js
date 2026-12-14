import React, { useCallback, useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  Platform,
  Linking,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as XLSX from 'xlsx';
import { initDB } from '../db/init';
import { getAllBoxes, getAllItems, setItemsFacebookListed } from '../services/inventoryRepo';
import { Alert } from '../services/alert';
import { ebayCompsUrl } from '../services/ebayLinks';
import { marketplaceCategory } from '../services/marketplaceCategory';
import { useTheme } from '../theme/ThemeProvider';

const MAX_ROWS = 50;
const CONDITION_MAP = {
  New: 'New',
  Used: 'Used - Good',
  'For parts': 'Used - Fair',
};

export default function MarketplaceExportScreen({ navigation }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [items, setItems] = useState([]);
  const [boxes, setBoxes] = useState([]);
  const [selected, setSelected] = useState({});
  const [price, setPrice] = useState('1');
  const [loading, setLoading] = useState(true);
  const [marking, setMarking] = useState(false);

  const load = useCallback(async () => {
    try {
      await initDB();
      const [data, boxData] = await Promise.all([getAllItems(), getAllBoxes()]);
      setItems(data || []);
      setBoxes(boxData || []);
    } catch (e) {
      console.log(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const selectedIds = Object.keys(selected).filter((id) => selected[id]);
  const toggle = (id) => {
    setSelected((current) => {
      if (!current[id] && selectedIds.length >= MAX_ROWS) {
        Alert.alert('Limit reached', `Facebook accepts up to ${MAX_ROWS} listings per file.`);
        return current;
      }
      return { ...current, [id]: !current[id] };
    });
  };

  const idsInBox = useCallback(
    (boxId) => items.filter((item) => item.boxId === boxId).map((item) => item.id),
    [items]
  );

  const toggleBox = (boxId) => {
    const ids = idsInBox(boxId);
    const allSelected = ids.length > 0 && ids.every((id) => selected[id]);
    setSelected((current) => {
      const next = { ...current };
      if (allSelected) {
        ids.forEach((id) => delete next[id]);
        return next;
      }
      let count = Object.keys(next).filter((id) => next[id]).length;
      for (const id of ids) {
        if (next[id]) continue;
        if (count >= MAX_ROWS) break;
        next[id] = true;
        count += 1;
      }
      return next;
    });
  };

  const selectAll = () => {
    setSelected(() => {
      const next = {};
      items.slice(0, MAX_ROWS).forEach((item) => {
        next[item.id] = true;
      });
      return next;
    });
  };

  const selectedListedAll =
    selectedIds.length > 0 &&
    selectedIds.every((id) => items.find((item) => item.id === id)?.facebookListed);

  const toggleSelectedFacebook = async () => {
    if (selectedIds.length === 0 || marking) return;
    setMarking(true);
    try {
      await setItemsFacebookListed(selectedIds, !selectedListedAll);
      await load();
    } catch (error) {
      Alert.alert('Could not update', error.message || 'Try again.');
    } finally {
      setMarking(false);
    }
  };

  const conditionFor = (item) => CONDITION_MAP[item.condition] || 'Used - Good';

  const categoryFor = (item) => marketplaceCategory(item);

  const descriptionFor = (item) => {
    const parts = [];
    if (item.condition) parts.push(`Condition: ${item.condition}`);
    if (item.description) parts.push(item.description);
    const setNumber = item.specifics?.['Set Number'];
    if (setNumber) parts.push(`Set #${setNumber}`);
    return parts.join('\n');
  };

  const exportFile = () => {
    if (Platform.OS !== 'web') {
      Alert.alert(
        'Use the browser',
        'Open the app in your computer browser to download the spreadsheet.'
      );
      return;
    }
    const chosen = items.filter((item) => selected[item.id]);
    if (chosen.length === 0) {
      Alert.alert('Nothing selected', 'Pick at least one item.');
      return;
    }
    const unitPrice = Math.max(1, Math.round(Number(price) || 1));

    const rows = chosen.map((item) => [
      String(item.name || '').slice(0, 150),
      unitPrice,
      conditionFor(item),
      descriptionFor(item).slice(0, 5000),
      categoryFor(item),
    ]);

    const sheet = XLSX.utils.aoa_to_sheet([
      ['TITLE', 'PRICE', 'CONDITION', 'DESCRIPTION', 'CATEGORY'],
      ...rows,
    ]);
    sheet['!cols'] = [{ wch: 60 }, { wch: 10 }, { wch: 18 }, { wch: 70 }, { wch: 30 }];
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Bulk Upload Template');
    XLSX.writeFile(book, `marketplace-upload-${new Date().toISOString().slice(0, 10)}.xlsx`);
    Alert.alert('Downloaded', `${rows.length} listing(s) exported. Upload it on Facebook, then add photos from the photo board.`);
  };

  const openBoard = () => {
    if (Platform.OS !== 'web') {
      Alert.alert('Use the browser', 'The photo board works best on your computer.');
      return;
    }
    const ids = selectedIds;
    const query = ids.length ? `?ids=${encodeURIComponent(ids.join(','))}` : '';
    const url = `${window.location.origin}/api/inventory/marketplace/photos${query}`;
    Linking.openURL(url);
  };

  const renderItem = ({ item }) => {
    const isSelected = Boolean(selected[item.id]);
    return (
      <TouchableOpacity style={styles.row} activeOpacity={0.75} onPress={() => toggle(item.id)}>
        <View style={[styles.checkbox, isSelected && styles.checkboxActive]}>
          {isSelected ? <Text style={styles.check}>✓</Text> : null}
        </View>
        <View style={styles.info}>
          <Text style={styles.name} numberOfLines={2}>
            {item.name}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {conditionFor(item)}
            {categoryFor(item) ? ` · ${categoryFor(item)}` : ''}
            {item.listedPrice ? ` · listed $${item.listedPrice}` : ''}
            {item.facebookListed ? ' · FB listed' : ''}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.comps}
          onPress={() => Linking.openURL(ebayCompsUrl(item.name))}
          hitSlop={6}
        >
          <Text style={styles.compsText}>comps</Text>
        </TouchableOpacity>
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.label}>Placeholder price (edit in the spreadsheet later)</Text>
        <TextInput
          style={styles.input}
          value={price}
          onChangeText={setPrice}
          keyboardType="numeric"
          placeholder="1"
          placeholderTextColor={colors.muted}
        />
        <Text style={styles.count}>
          {selectedIds.length} / {MAX_ROWS} selected
        </Text>
        <Text style={styles.meta}>Category is filled in for you (toys, electronics, music…)</Text>
        <View style={styles.chipRow}>
          <TouchableOpacity style={styles.chip} onPress={selectAll} activeOpacity={0.8}>
            <Text style={styles.chipText}>All ({Math.min(items.length, MAX_ROWS)})</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.chip}
            onPress={() => setSelected({})}
            activeOpacity={0.8}
          >
            <Text style={styles.chipText}>Clear</Text>
          </TouchableOpacity>
          {boxes.map((box) => {
            const ids = idsInBox(box.id);
            if (ids.length === 0) return null;
            const allSelected = ids.length > 0 && ids.every((id) => selected[id]);
            return (
              <TouchableOpacity
                key={box.id}
                style={[styles.chip, allSelected && styles.chipActive]}
                onPress={() => toggleBox(box.id)}
                activeOpacity={0.8}
              >
                <Text style={[styles.chipText, allSelected && styles.chipTextActive]}>
                  {box.name} ({ids.length})
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <TouchableOpacity style={styles.primary} onPress={exportFile} activeOpacity={0.8}>
          <Text style={styles.primaryText}>Download .xlsx</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.secondary} onPress={openBoard} activeOpacity={0.8}>
          <Text style={styles.secondaryText}>Open photo board</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.secondary}
          onPress={toggleSelectedFacebook}
          activeOpacity={0.8}
          disabled={marking || selectedIds.length === 0}
        >
          <Text style={styles.secondaryText}>
            {selectedListedAll
              ? `Undo Facebook listing (${selectedIds.length})`
              : `Mark ${selectedIds.length || ''} as listed on Facebook`}
          </Text>
        </TouchableOpacity>
      </View>
      {loading ? <Text style={styles.message}>Loading...</Text> : null}
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      />
    </View>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: { padding: 16, gap: 8 },
    label: { color: colors.muted, fontSize: 13 },
    input: {
      backgroundColor: colors.inputBg,
      borderWidth: 1,
      borderColor: colors.border,
      color: colors.text,
      padding: 10,
      borderRadius: 8,
    },
    count: { color: colors.muted, fontSize: 13 },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
    chip: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
    },
    chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    chipText: { color: colors.text, fontSize: 12, fontWeight: '600' },
    chipTextActive: { color: '#fff' },
    primary: {
      backgroundColor: colors.primary,
      paddingVertical: 12,
      borderRadius: 10,
      alignItems: 'center',
    },
    primaryText: { color: '#fff', fontWeight: '700' },
    secondary: {
      paddingVertical: 12,
      borderRadius: 10,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: colors.border,
    },
    secondaryText: { color: colors.text, fontWeight: '600' },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    checkbox: {
      width: 24,
      height: 24,
      borderRadius: 6,
      borderWidth: 2,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 12,
    },
    checkboxActive: { borderColor: colors.primary, backgroundColor: colors.primary },
    check: { color: '#fff', fontWeight: '700' },
    info: { flex: 1 },
    name: { color: colors.text, fontWeight: '600' },
    meta: { color: colors.muted, fontSize: 12, marginTop: 2 },
    comps: {
      marginLeft: 10,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 8,
      backgroundColor: colors.primary,
    },
    compsText: { color: '#ffffff', fontSize: 14, fontWeight: '700' },
    message: { color: colors.muted, textAlign: 'center', marginTop: 20 },
  });
