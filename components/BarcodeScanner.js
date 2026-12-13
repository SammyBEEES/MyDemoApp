import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Button, ActivityIndicator, Modal, Pressable } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeProvider';

const BARCODE_TYPES = [
  'ean13',
  'ean8',
  'upc_a',
  'upc_e',
  'code128',
  'code39',
  'code93',
  'itf14',
  'codabar',
  'qr',
];

function ScannerModal({ onClose, onScanned }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  // Default on: most scanning happens indoors and the light helps it lock focus.
  const [torch, setTorch] = useState(true);
  const [zoom, setZoom] = useState(0);

  // "Focus pump": nudging zoom makes the camera reconfigure, which usually
  // starts a fresh autofocus cycle. Deliberate press only, no constant jitter.
  const refocus = () => {
    setZoom((current) => Math.min(1, current + 0.05));
    setTimeout(() => setZoom((current) => Math.max(0, current - 0.05)), 400);
  };
  const lastScan = useRef({ data: null, at: 0 });
  const requestedPermission = useRef(false);

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain && !requestedPermission.current) {
      requestedPermission.current = true;
      requestPermission();
    }
  }, [permission, requestPermission]);

  const handleScanned = ({ data }) => {
    if (scanned || !data) return;
    const now = Date.now();
    if (lastScan.current.data === data && now - lastScan.current.at < 2000) return;
    lastScan.current = { data, at: now };
    setScanned(true);
    if (onScanned) onScanned(data);
  };

  const renderContent = () => {
    if (!permission) {
      return (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.message}>Checking camera permission...</Text>
        </View>
      );
    }

    if (!permission.granted) {
      return (
        <View style={styles.center}>
          <Text style={styles.message}>Camera access is needed to scan barcodes.</Text>
          {permission.canAskAgain ? (
            <Button title="Allow Camera" onPress={requestPermission} />
          ) : (
            <Text style={styles.message}>Enable camera access in system settings.</Text>
          )}
        </View>
      );
    }

    return (
      <View style={styles.cameraWrap}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          zoom={zoom}
          barcodeScannerSettings={{ barcodeTypes: BARCODE_TYPES }}
          onBarcodeScanned={scanned ? undefined : handleScanned}
        />
        <View pointerEvents="none" style={styles.overlay}>
          <View style={styles.frame} />
          <Text style={styles.hint}>
            {scanned ? 'Barcode captured' : 'Fill the box with the barcode'}
          </Text>
          <Text style={styles.hintSmall}>
            Blurry or not locking? Step back and use the zoom buttons.
          </Text>
        </View>
        <View style={[styles.controls, { paddingBottom: insets.bottom + 16 }]}>
          <Pressable
            style={[styles.control, torch && styles.controlActive]}
            onPress={() => setTorch((value) => !value)}
          >
            <Text style={[styles.controlText, torch && styles.controlTextActive]}>
              {torch ? 'Light on' : 'Light off'}
            </Text>
          </Pressable>
          <Pressable style={styles.control} onPress={refocus}>
            <Text style={styles.controlText}>Refocus</Text>
          </Pressable>
          {[0, 0.15, 0.3, 0.45].map((level, index) => (
            <Pressable
              key={level}
              style={[styles.control, Math.abs(zoom - level) < 0.01 && styles.controlActive]}
              onPress={() => setZoom(level)}
            >
              <Text
                style={[
                  styles.controlText,
                  Math.abs(zoom - level) < 0.01 && styles.controlTextActive,
                ]}
              >
                {index === 0 ? '1x' : `${index + 1}x`}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    );
  };

  return (
    <Modal visible animationType="fade" onRequestClose={onClose}>
      <View style={styles.container}>
        <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
          <Text style={styles.title}>Scan Barcode</Text>
          <Button title="Close" onPress={onClose} />
        </View>
        {renderContent()}
      </View>
    </Modal>
  );
}

// Mounted only while open, so scan/torch/zoom state starts fresh every time.
export default function BarcodeScanner({ visible, ...rest }) {
  if (!visible) return null;
  return <ScannerModal {...rest} />;
}

const createStyles = (colors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingBottom: 16,
      backgroundColor: colors.card,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    title: { fontSize: 20, fontWeight: '700', color: colors.text },
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
      backgroundColor: colors.background,
    },
    message: { textAlign: 'center', marginVertical: 12, color: colors.muted },
    cameraWrap: { flex: 1, backgroundColor: '#000' },
    overlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: 'center',
      justifyContent: 'center',
    },
    frame: {
      width: '86%',
      height: 230,
      borderWidth: 2,
      borderColor: '#fff',
      borderRadius: 12,
      backgroundColor: 'rgba(255,255,255,0.08)',
    },
    hint: { color: '#fff', marginTop: 16, fontSize: 16, textAlign: 'center' },
    hintSmall: { color: '#d8d8d8', marginTop: 6, fontSize: 13, textAlign: 'center', paddingHorizontal: 32 },
    controls: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      flexDirection: 'row',
      justifyContent: 'center',
      gap: 10,
      paddingTop: 12,
      paddingHorizontal: 16,
      backgroundColor: 'rgba(0,0,0,0.45)',
    },
    control: {
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.5)',
    },
    controlActive: { backgroundColor: 'rgba(255,255,255,0.9)' },
    controlText: { color: '#fff', fontWeight: '700', fontSize: 13 },
    controlTextActive: { color: '#111' },
  });
