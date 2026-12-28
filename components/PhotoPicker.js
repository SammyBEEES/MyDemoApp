import React, { useMemo } from 'react';
import { View, Text, Image, Button, Pressable, TouchableOpacity, StyleSheet } from 'react-native';
import { Alert } from '../services/alert';
import * as ImagePicker from 'expo-image-picker';
import { useTheme } from '../theme/ThemeProvider';

export default function PhotoPicker({ photos, onChange, label = 'Photos (optional)', hideButtons = false, compact = false }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const list = photos || [];

  const addPhoto = (uri) => {
    onChange([...list, uri]);
  };

  const pickFromLibrary = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.8,
      });
      if (!result.canceled && result.assets?.[0]) {
        addPhoto(result.assets[0].uri);
      }
    } catch {
      Alert.alert('Error', 'Could not open your photo library.');
    }
  };

  const takePhoto = async () => {
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (perm.status !== 'granted') {
        Alert.alert('Permission needed', 'Camera permission required');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({ quality: 0.8 });
      if (!result.canceled && result.assets?.[0]) {
        addPhoto(result.assets[0].uri);
      }
    } catch {
      Alert.alert('Error', 'Could not open the camera.');
    }
  };

  const removePhoto = (index) => {
    onChange(list.filter((_, itemIndex) => itemIndex !== index));
  };

  if (compact) {
    return (
      <View style={styles.compactWrap}>
        <Text style={styles.compactLabel}>
          {label}
          {list.length ? ` (${list.length})` : ''}
        </Text>
        {hideButtons ? null : (
          <View style={styles.compactBar}>
            <TouchableOpacity style={styles.compactBtn} onPress={pickFromLibrary} activeOpacity={0.8}>
              <Text style={styles.compactBtnText}>＋ Add photo</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.compactBtn} onPress={takePhoto} activeOpacity={0.8}>
              <Text style={styles.compactBtnText}>Take photo</Text>
            </TouchableOpacity>
          </View>
        )}
        {list.length > 0 ? (
          <View style={styles.compactThumbRow}>
            {list.map((uri, index) => (
              <View key={`${uri}-${index}`} style={styles.thumbWrap}>
                <Image source={{ uri }} style={styles.compactThumb} />
                <Pressable style={styles.remove} hitSlop={8} onPress={() => removePhoto(index)}>
                  <Text style={styles.removeText}>×</Text>
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      {hideButtons ? null : (
        <View style={styles.buttons}>
          <Button title="Add Photo" onPress={pickFromLibrary} />
          <Button title="Take Photo" onPress={takePhoto} />
        </View>
      )}
      {list.length > 0 ? (
        <View style={styles.thumbRow}>
          {list.map((uri, index) => (
            <View key={`${uri}-${index}`} style={styles.thumbWrap}>
              <Image source={{ uri }} style={styles.thumb} />
              <Pressable style={styles.remove} hitSlop={8} onPress={() => removePhoto(index)}>
                <Text style={styles.removeText}>×</Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : (
        <Text style={styles.hint}>No photos yet.</Text>
      )}
    </View>
  );
}

const createStyles = (colors) =>
  StyleSheet.create({
    label: { fontWeight: '600', color: colors.text, marginBottom: 6 },
    buttons: { flexDirection: 'row', gap: 10, marginBottom: 10 },
    thumbRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 10 },
    thumbWrap: { position: 'relative' },
    thumb: { width: 84, height: 84, borderRadius: 8, backgroundColor: colors.thumb },
    remove: {
      position: 'absolute',
      top: -6,
      right: -6,
      width: 22,
      height: 22,
      borderRadius: 11,
      backgroundColor: colors.text,
      alignItems: 'center',
      justifyContent: 'center',
    },
    removeText: { color: colors.background, fontSize: 15, fontWeight: '700', lineHeight: 17 },
    hint: { color: colors.muted, marginBottom: 10 },
    compactWrap: { marginBottom: 6 },
    compactLabel: { color: colors.text, fontSize: 13, fontWeight: '600', marginBottom: 4 },
    compactBar: { flexDirection: 'row', gap: 8 },
    compactBtn: {
      flex: 1,
      minHeight: 56,
      paddingHorizontal: 12,
      paddingVertical: 14,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.primary,
      backgroundColor: colors.cardAlt,
      alignItems: 'center',
      justifyContent: 'center',
    },
    compactBtnText: { color: colors.primary, fontSize: 15, fontWeight: '800' },
    compactThumbRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 },
    compactThumb: { width: 96, height: 96, borderRadius: 10, backgroundColor: colors.thumb },
  });
