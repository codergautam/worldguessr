import { Modal, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors, getCurrentLanguage, t } from '../../shared';
import { nameFromCode } from '../../shared/data/countryHelpers';
import { Pressable } from '../ui/SfxPressable';
import { CLOSE_BOX } from './hubLayout';
import { Outline } from './hubTiles';

const SOFT = 'rgba(255, 255, 255, 0.85)';

export function SmallNationsInfo() {
  return (
    <View style={styles.smallInfo}>
      <Text style={styles.smallText}>{t('quizSmallNationsInfo')}</Text>
      <View style={styles.smallExamples}>
        {['GM', 'FJ'].map((code) => (
          <View key={code} style={styles.smallExample}>
            <View style={styles.exampleMap}><Outline code={code} maxW={106} maxH={56} fill="#72e695" /></View>
            <Text style={styles.smallText}>{nameFromCode(code, getCurrentLanguage())}</Text>
          </View>
        ))}
      </View>
      <Text style={styles.smallText}>{t('quizSmallNationsShape')}</Text>
      <Text style={styles.smallText}>{t('quizSmallNationsChoice')}</Text>
    </View>
  );
}

export function SmallNationsDialog({ onClose }: { onClose: () => void }) {
  const { width } = useWindowDimensions();
  return (
    <Modal supportedOrientations={['portrait', 'landscape']} transparent animationType="fade" onRequestClose={onClose}>
      <SafeAreaView style={styles.friendsDock}>
        <Pressable sfx="none" style={styles.pickerBackdrop} accessibilityLabel={t('close')} onPress={onClose} />
        <View style={[styles.smallNationsDialog, { maxWidth: Math.min(width - 32, 360), maxHeight: '92%', paddingTop: 12 }]} accessibilityViewIsModal>
          <View style={styles.sheetHead}>
            <Text accessibilityRole="header" style={styles.sheetName}>{t('quizSmallNationsTitle')}</Text>
            <Pressable style={styles.closeBox} accessibilityRole="button" accessibilityLabel={t('close')} onPress={onClose}>
              <Ionicons name="close" size={22} color={colors.white} />
            </Pressable>
          </View>
          <ScrollView><SmallNationsInfo /></ScrollView>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sheetName: { flex: 1, color: SOFT, fontFamily: 'Lexend-SemiBold', fontSize: 19 },
  closeBox: { width: CLOSE_BOX, height: CLOSE_BOX, margin: (40 - CLOSE_BOX) / 2, alignItems: 'center', justifyContent: 'center' },
  pickerBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0, 0, 0, 0.65)' },
  friendsDock: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  smallNationsDialog: { width: '100%', maxWidth: 360, paddingHorizontal: 16, paddingBottom: 12, borderRadius: 18, backgroundColor: 'rgb(12, 14, 13)' },
  smallInfo: { width: '100%', gap: 12, paddingVertical: 10 },
  smallText: { color: SOFT, fontFamily: 'Lexend', fontSize: 14, lineHeight: 21 },
  smallExamples: { flexDirection: 'row', justifyContent: 'space-evenly' },
  smallExample: { alignItems: 'center', gap: 4 },
  exampleMap: { height: 56, justifyContent: 'center' },
});
