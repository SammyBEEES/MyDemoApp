import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, FlatList, StyleSheet, RefreshControl, TouchableOpacity } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { initDB } from '../db/init';
import { getSales, getAllItems, getAllBoxes, getPurchases, checkMileage } from '../services/inventoryRepo';
import { useTheme } from '../theme/ThemeProvider';

const money = (value) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(
    Number(value) || 0
  );

const saleNet = (sale) =>
  (Number(sale.salePrice) || 0) +
  (Number(sale.shippingCharged) || 0) -
  (Number(sale.fees) || 0) -
  (Number(sale.shippingCost) || 0);

const saleProfit = (sale) => saleNet(sale) - (Number(sale.costBasis) || 0);

export default function ReportsScreen({ navigation }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [sales, setSales] = useState([]);
  const [items, setItems] = useState([]);
  const [purchases, setPurchases] = useState([]);
  const [boxes, setBoxes] = useState([]);
  const [mileage, setMileage] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      await initDB();
      const [saleData, itemData, purchaseData, boxData, mileageData] = await Promise.all([
        getSales(),
        getAllItems(),
        getPurchases(),
        getAllBoxes(),
        checkMileage().catch(() => null),
      ]);
      setMileage(mileageData);
      setSales(saleData || []);
      setItems(itemData || []);
      setPurchases(purchaseData || []);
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

  const totals = useMemo(() => {
    const sum = (fn) => sales.reduce((acc, sale) => acc + (Number(fn(sale)) || 0), 0);
    const revenue = sum((s) => (Number(s.salePrice) || 0) + (Number(s.shippingCharged) || 0));
    const fees = sum((s) => s.fees);
    const shipping = sum((s) => s.shippingCost);
    const costBasis = sum((s) => s.costBasis);
    const units = sum((s) => s.quantity || 1);
    return { revenue, fees, shipping, costBasis, units, profit: revenue - fees - shipping - costBasis };
  }, [sales]);

  const valuation = useMemo(() => {
    const purchaseById = Object.fromEntries((purchases || []).map((p) => [p.id, p]));
    let value = 0;
    let units = 0;
    let costed = 0;
    let uncosted = 0;
    for (const item of items || []) {
      const qty = Number(item.quantity) || 0;
      if (qty <= 0) continue;
      units += qty;
      const purchase = purchaseById[item.purchaseId];
      const lotUnits = Number(purchase?.quantity) || 0;
      if (!purchase || lotUnits <= 0) {
        uncosted += 1;
        continue;
      }
      value += ((Number(purchase.cost) || 0) / lotUnits) * qty;
      costed += 1;
    }
    return { value, units, costed, uncosted };
  }, [items, purchases]);

  const boxById = useMemo(
    () => Object.fromEntries((boxes || []).map((b) => [b.id, b])),
    [boxes]
  );

  const renderSale = ({ item }) => (
    <View style={styles.saleRow}>
      <View style={styles.saleInfo}>
        <Text style={styles.saleName} numberOfLines={2}>
          {item.itemName || 'Sale'}
        </Text>
        <Text style={styles.saleMeta}>
          {new Date(item.soldDate || item.createdAt || 0).toLocaleDateString()} ·{' '}
          {item.channel || 'local'} · qty {item.quantity || 1}
        </Text>
      </View>
      <View style={styles.saleAmounts}>
        <Text style={styles.saleNet}>{money(saleNet(item))}</Text>
        <Text style={[styles.saleProfit, saleProfit(item) < 0 && styles.loss]}>
          {money(saleProfit(item))}
        </Text>
      </View>
    </View>
  );

  return (
    <FlatList
      style={styles.container}
      data={sales}
      keyExtractor={(item) => item.id}
      renderItem={renderSale}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      ListHeaderComponent={
        <View style={styles.header}>
          <View style={styles.card}>
            <Text style={styles.cardLabel}>Sales</Text>
            <Text style={styles.big}>{money(totals.profit)}</Text>
            <Text style={styles.cardSub}>
              {sales.length === 0
                ? 'no sales recorded yet - mark an item as sold to start'
                : `profit on ${money(totals.revenue)} revenue`}
            </Text>
            <View style={styles.grid}>
              <View style={styles.gridItem}>
                <Text style={styles.gridLabel}>Fees</Text>
                <Text style={styles.gridValue}>{money(totals.fees)}</Text>
              </View>
              <View style={styles.gridItem}>
                <Text style={styles.gridLabel}>Shipping</Text>
                <Text style={styles.gridValue}>{money(totals.shipping)}</Text>
              </View>
              <View style={styles.gridItem}>
                <Text style={styles.gridLabel}>Cost of goods</Text>
                <Text style={styles.gridValue}>{money(totals.costBasis)}</Text>
              </View>
              <View style={styles.gridItem}>
                <Text style={styles.gridLabel}>Units sold</Text>
                <Text style={styles.gridValue}>{totals.units}</Text>
              </View>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardLabel}>Inventory at cost</Text>
            {valuation.costed > 0 ? (
              <Text style={styles.big}>{money(valuation.value)}</Text>
            ) : (
              <Text style={styles.bigEmpty}>No cost data yet</Text>
            )}
            <Text style={styles.cardSub}>
              {valuation.units} unit(s) across {items.length} item(s)
            </Text>
            {valuation.uncosted > 0 ? (
              <Text style={styles.hint}>
                {valuation.uncosted} item(s) have no purchase linked, so they have no cost basis.
                Record a purchase and add the items to it to value them.
              </Text>
            ) : (
              <Text style={styles.hint}>Based on each lot's cost divided by its quantity.</Text>
            )}
          </View>

          {mileage ? (
            <View style={styles.card}>
              <Text style={styles.cardLabel}>Mileage check</Text>
              <Text style={styles.big}>{mileage.totalMiles} mi</Text>
              <Text style={styles.cardSub}>
                {mileage.issues?.length
                  ? `${mileage.issues.length} thing(s) to look at`
                  : 'No problems found'}
              </Text>
              {(mileage.issues || []).slice(0, 8).map((issue, index) => (
                <Text
                  key={`${issue.purchaseId || 'day'}-${index}`}
                  style={issue.severity === 'warning' ? styles.issueWarning : styles.issueInfo}
                >
                  {issue.severity === 'warning' ? '⚠ ' : '· '}
                  {issue.message}
                </Text>
              ))}
              {mileage.issues?.length > 8 ? (
                <Text style={styles.hint}>…and {mileage.issues.length - 8} more.</Text>
              ) : null}
            </View>
          ) : null}

          <TouchableOpacity
            style={styles.exportButton}
            onPress={() => navigation.navigate('MarketplaceExport')}
            activeOpacity={0.8}
          >
            <Text style={styles.exportText}>Facebook bulk upload (.xlsx)</Text>
          </TouchableOpacity>

          <Text style={styles.sectionTitle}>Sales history</Text>
          {sales.length === 0 ? (
            <Text style={styles.empty}>No sales recorded yet.</Text>
          ) : null}
        </View>
      }
      ListFooterComponent={
        boxes.length ? (
          <Text style={styles.footer}>
            Inventory spans {boxes.length} box(es). Valuation excludes sold items.
          </Text>
        ) : null
      }
    />
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: { padding: 16 },
    card: {
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      padding: 16,
      marginBottom: 12,
    },
    cardLabel: { color: colors.muted, fontWeight: '700', textTransform: 'uppercase', fontSize: 12, letterSpacing: 0.7 },
    big: { color: colors.text, fontSize: 30, fontWeight: '800', marginTop: 6 },
    bigEmpty: { color: colors.muted, fontSize: 20, fontWeight: '700', marginTop: 8 },
    issueWarning: { color: '#b00020', fontSize: 12, marginTop: 8 },
    issueInfo: { color: colors.muted, fontSize: 12, marginTop: 8 },
    cardSub: { color: colors.muted, fontSize: 14, marginTop: 2 },
    hint: { color: colors.muted, fontSize: 12, marginTop: 10, fontStyle: 'italic' },
    grid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 14 },
    gridItem: { width: '50%', paddingVertical: 6 },
    gridLabel: { color: colors.muted, fontSize: 12 },
    gridValue: { color: colors.text, fontSize: 16, fontWeight: '700' },
    sectionTitle: { color: colors.muted, fontWeight: '700', fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 8, marginBottom: 8, marginLeft: 2 },
    empty: { color: colors.muted, textAlign: 'center', marginTop: 12 },
    saleRow: {
      flexDirection: 'row',
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    saleInfo: { flex: 1, marginRight: 12 },
    saleName: { color: colors.text, fontWeight: '600', fontSize: 15 },
    saleMeta: { color: colors.muted, fontSize: 12, marginTop: 2 },
    saleAmounts: { alignItems: 'flex-end' },
    saleNet: { color: colors.text, fontWeight: '700' },
    saleProfit: { color: '#2e7d32', fontWeight: '700', fontSize: 13, marginTop: 2 },
    loss: { color: '#b00020' },
    footer: { color: colors.muted, fontSize: 12, textAlign: 'center', marginTop: 16, marginHorizontal: 24 },
    exportButton: {
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      padding: 14,
      alignItems: 'center',
      marginBottom: 8,
    },
    exportText: { color: colors.text, fontWeight: '600' },
  });
