import React, { useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, Pressable, Modal, StyleSheet } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const pad = (value) => String(value).padStart(2, '0');

export const toIsoDate = (date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const parseIsoDate = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
};

export const formatDisplayDate = (value) => {
  const date = parseIsoDate(value);
  if (!date) return '';
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())}/${date.getFullYear()}`;
};

export default function DateField({ value, onChange, placeholder = 'Select date', style, textStyle, hideIcon = false }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [open, setOpen] = useState(false);
  const selected = parseIsoDate(value);
  const [cursor, setCursor] = useState(() => {
    const base = selected || new Date();
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });

  const openPicker = () => {
    const base = parseIsoDate(value) || new Date();
    setCursor(new Date(base.getFullYear(), base.getMonth(), 1));
    setOpen(true);
  };

  const weeks = useMemo(() => {
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < firstDay; i += 1) cells.push(null);
    for (let day = 1; day <= daysInMonth; day += 1) cells.push(day);
    while (cells.length % 7 !== 0) cells.push(null);
    const rows = [];
    for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
    return rows;
  }, [cursor]);

  const today = new Date();
  const todayIso = toIsoDate(today);
  const selectedIso = selected ? toIsoDate(selected) : '';

  const shiftMonth = (delta) => {
    setCursor((current) => new Date(current.getFullYear(), current.getMonth() + delta, 1));
  };

  const pick = (day) => {
    const date = new Date(cursor.getFullYear(), cursor.getMonth(), day);
    onChange(toIsoDate(date));
    setOpen(false);
  };

  return (
    <>
      <TouchableOpacity style={[styles.field, style]} activeOpacity={0.7} onPress={openPicker}>
        <Text
          style={[
            styles.valueText,
            !value && styles.placeholderText,
            textStyle,
          ]}
          numberOfLines={1}
        >
          {value ? formatDisplayDate(value) || value : placeholder}
        </Text>
        {hideIcon ? null : <Text style={[styles.icon, textStyle]}>📅</Text>}
      </TouchableOpacity>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.header}>
              <TouchableOpacity style={styles.nav} onPress={() => shiftMonth(-1)} hitSlop={8}>
                <Text style={styles.navText}>‹</Text>
              </TouchableOpacity>
              <Text style={styles.monthLabel}>
                {MONTHS[cursor.getMonth()]} {cursor.getFullYear()}
              </Text>
              <TouchableOpacity style={styles.nav} onPress={() => shiftMonth(1)} hitSlop={8}>
                <Text style={styles.navText}>›</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.weekRow}>
              {WEEKDAYS.map((day, index) => (
                <Text key={`${day}-${index}`} style={styles.weekday}>
                  {day}
                </Text>
              ))}
            </View>

            {weeks.map((week, weekIndex) => (
              <View key={weekIndex} style={styles.weekRow}>
                {week.map((day, dayIndex) => {
                  if (day === null) {
                    return <View key={`empty-${dayIndex}`} style={styles.dayCell} />;
                  }
                  const iso = toIsoDate(new Date(cursor.getFullYear(), cursor.getMonth(), day));
                  const isSelected = iso === selectedIso;
                  const isToday = iso === todayIso;
                  return (
                    <TouchableOpacity
                      key={iso}
                      style={styles.dayCell}
                      activeOpacity={0.7}
                      onPress={() => pick(day)}
                    >
                      <View
                        style={[
                          styles.dayCircle,
                          isToday && styles.dayToday,
                          isSelected && styles.daySelected,
                        ]}
                      >
                        <Text
                          style={[
                            styles.dayText,
                            isSelected && styles.dayTextSelected,
                          ]}
                        >
                          {day}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}

            <View style={styles.footer}>
              <TouchableOpacity
                style={styles.footerButton}
                onPress={() => {
                  onChange(todayIso);
                  setOpen(false);
                }}
              >
                <Text style={styles.footerText}>Today</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.footerButton} onPress={() => setOpen(false)}>
                <Text style={styles.footerText}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    field: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    valueText: { flex: 1 },
    placeholderText: { color: colors.muted },
    icon: { fontSize: 16 },
    backdrop: {
      flex: 1,
      backgroundColor: colors.overlay,
      justifyContent: 'center',
      alignItems: 'center',
      padding: 20,
    },
    sheet: {
      width: '100%',
      maxWidth: 360,
      backgroundColor: colors.card,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 14,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 8,
    },
    nav: { paddingHorizontal: 12, paddingVertical: 6 },
    navText: { color: colors.text, fontSize: 26, fontWeight: '700', lineHeight: 30 },
    monthLabel: { color: colors.text, fontSize: 17, fontWeight: '800' },
    weekRow: { flexDirection: 'row' },
    weekday: {
      width: '14.2857%',
      textAlign: 'center',
      color: colors.muted,
      fontSize: 12,
      fontWeight: '700',
      paddingVertical: 6,
    },
    dayCell: { width: '14.2857%', alignItems: 'center', paddingVertical: 4 },
    dayCircle: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
    },
    dayToday: { borderWidth: 1, borderColor: colors.primary },
    daySelected: { backgroundColor: colors.primary, borderColor: colors.primary },
    dayText: { color: colors.text, fontSize: 15 },
    dayTextSelected: { color: colors.primaryText, fontWeight: '800' },
    footer: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: 8,
      marginTop: 8,
    },
    footerButton: {
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
    },
    footerText: { color: colors.text, fontWeight: '700' },
  });
