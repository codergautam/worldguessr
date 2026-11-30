/**
 * The Quizzes page (web: components/quiz/QuizzesPage.js, its phone layout):
 * the modes as rows, and a tap opens the mode's card as a bottom sheet with a
 * preview, its best, the region and Play. Everything comes from the catalog
 * (@shared/modes), so a new mode appears here with no code.
 */
import { useCallback, useRef, useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import { REGIONS } from '@shared/modes/catalog';
import {
  HUB_GROUPS, HUB_ORDER, MODE_LABEL_KEYS, MODE_PROMPT_KEYS, fmtBest, groupKey, quizOf, regionKey,
} from '@shared/modes/client';
import SiteBackground from '../../src/components/SiteBackground';
import { Pressable } from '../../src/components/ui/SfxPressable';
import { HubPreview, HubTile } from '../../src/components/quiz/hubTiles';
import { colors, t } from '../../src/shared';
import { haptics } from '../../src/services/haptics';
import { runGameInterstitial } from '../../src/services/ads';
import { readBests, readHubChoices, saveIslands, saveRegion, type QuizBests } from '../../src/services/quizStore';
import { useSiteAccent } from '../../src/store/siteBackgroundStore';
import { spacing, fontSizes } from '../../src/styles/theme';
import { GAME_HUD_MAX_FONT_MULT } from '../../src/styles/webType';

const TILE = 56;

export default function QuizHubScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const accent = useSiteAccent();
  const [bests, setBests] = useState<QuizBests>({});
  const [region, setRegion] = useState('all');
  const [islands, setIslands] = useState(false);
  // The mode whose sheet is open; `shown` keeps its content through the close.
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(HUB_ORDER[0]);
  const launchingRef = useRef(false);

  // Back from a run: its new best is on the row.
  useFocusEffect(useCallback(() => {
    launchingRef.current = false;
    readBests().then(setBests);
    readHubChoices().then((c) => {
      setRegion(c.region);
      setIslands(c.islands);
    });
  }, []));

  const spec = quizOf(shown);
  const best = (id: string) => (bests[id] > 0 ? t('quizBest', { score: fmtBest(id, bests[id]) }) : null);

  const play = async () => {
    if (launchingRef.current || !spec) return;
    launchingRef.current = true;
    haptics.medium();
    // Never navigate underneath a full-screen ad (as Singleplayer on home), and
    // never show one while the sheet is still closing: the sheet stays up
    // under the ad and goes with the push.
    await runGameInterstitial('singleplayer').catch(() => {});
    setOpen(false);
    router.push({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      pathname: '/quiz/[mode]' as any,
      params: { mode: shown, region: spec.supportsRegion ? region : 'all', islands: spec.race && islands ? '1' : '0' },
    });
  };

  return (
    <View style={styles.container}>
      <SiteBackground style={StyleSheet.absoluteFillObject} />
      <View style={styles.darkOverlay} />
      <LinearGradient
        colors={['rgba(20, 65, 25, 0.85)', 'rgba(20, 65, 25, 0.6)', 'rgba(0, 0, 0, 0.7)']}
        style={StyleSheet.absoluteFillObject}
      />
      <SafeAreaView style={styles.flex} edges={['top', 'left', 'right']}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} style={styles.headerBtn} accessibilityLabel={t('back')}>
            <Ionicons name="close" size={24} color={colors.white} />
          </Pressable>
          <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.headerTitle}>{t('quizModes')}</Text>
          <View style={styles.headerBtn} />
        </View>

        <ScrollView contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xl }]} showsVerticalScrollIndicator={false}>
          {HUB_GROUPS.map((group) => (
            <View key={group ?? 'all'} style={styles.group}>
              {group && <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.groupHead}>{t(groupKey(group))}</Text>}
              {HUB_ORDER.filter((id) => !group || quizOf(id)?.group === group).map((id) => (
                <Pressable
                  key={id}
                  sfx="ui"
                  onPress={() => {
                    haptics.light();
                    setShown(id);
                    setOpen(true);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t(MODE_LABEL_KEYS[id])}
                  style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                >
                  <View style={styles.tile}><HubTile mode={id} size={TILE} /></View>
                  <View style={styles.rowText}>
                    <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.rowName} numberOfLines={1}>{t(MODE_LABEL_KEYS[id])}</Text>
                    <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.rowSub} numberOfLines={1}>{t(MODE_PROMPT_KEYS[id])}</Text>
                  </View>
                  {best(id) && <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.rowBest}>{fmtBest(id, bests[id])}</Text>}
                  <Ionicons name="chevron-forward" size={18} color="rgba(255, 255, 255, 0.7)" />
                </Pressable>
              ))}
            </View>
          ))}
        </ScrollView>
      </SafeAreaView>

      <Modal visible={open} transparent animationType="slide" statusBarTranslucent supportedOrientations={['portrait', 'landscape']} onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.scrim} sfx="none" onPress={() => setOpen(false)} accessibilityLabel={t('close')} />
        {spec && (
          <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
            <View style={styles.grab} />
            <View style={styles.sheetHead}>
              <View style={styles.tile}><HubTile mode={shown} size={TILE} /></View>
              <View style={styles.rowText}>
                <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.sheetName} numberOfLines={1}>{t(MODE_LABEL_KEYS[shown])}</Text>
                {best(shown) && <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.rowSub}>{best(shown)}</Text>}
              </View>
              <Pressable onPress={() => setOpen(false)} style={styles.headerBtn} accessibilityLabel={t('close')}>
                <Ionicons name="close" size={22} color={colors.white} />
              </Pressable>
            </View>

            <View style={styles.stage}>
              <HubPreview mode={shown} region={region} on={open} size={150} />
            </View>
            <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.ask}>{t(MODE_PROMPT_KEYS[shown])}</Text>

            {spec.supportsRegion && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} accessibilityLabel={t('quizRegion')}>
                {REGIONS.map((r: string) => {
                  const on = r === region;
                  return (
                    <Pressable
                      key={r}
                      onPress={() => {
                        haptics.selection();
                        setRegion(r);
                        saveRegion(r);
                      }}
                      accessibilityState={{ selected: on }}
                      style={[styles.chip, on && { backgroundColor: colors.white }]}
                    >
                      <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.chipText, on && { color: colors.primaryDark }]}>{t(regionKey(r))}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}

            <View style={styles.actions}>
              <Pressable
                sfx="ui"
                onPress={play}
                accessibilityRole="button"
                style={({ pressed }) => [styles.play, { backgroundColor: pressed ? accent.deep : accent.primary }]}
              >
                <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.playText}>{t('quizPlay')}</Text>
                <Ionicons name="play" size={18} color={colors.white} />
              </Pressable>
              {/* A race's one choice: its island nations on the board too. */}
              {spec.race && (
                <Pressable
                  onPress={() => {
                    haptics.selection();
                    setIslands(!islands);
                    saveIslands(!islands);
                  }}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: islands }}
                  style={styles.option}
                >
                  <Ionicons name={islands ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={colors.white} />
                  <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.optionText}>{t('quizIslands')}</Text>
                </Pressable>
              )}
            </View>
          </View>
        )}
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  darkOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0, 0, 0, 0.6)' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  headerBtn: { width: 40, height: 40, justifyContent: 'center', alignItems: 'center' },
  headerTitle: { color: colors.white, fontSize: fontSizes.lg, fontFamily: 'Lexend-Bold' },
  list: { paddingHorizontal: spacing.lg, gap: spacing.lg, width: '100%', maxWidth: 560, alignSelf: 'center' },
  group: { gap: spacing.sm },
  groupHead: {
    color: colors.textMuted,
    fontFamily: 'Lexend-SemiBold',
    fontSize: fontSizes.xs,
    letterSpacing: 1,
    textTransform: 'uppercase',
    marginTop: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  rowPressed: { backgroundColor: 'rgba(255, 255, 255, 0.16)' },
  tile: {
    width: TILE,
    height: TILE,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
  },
  rowText: { flex: 1, gap: 2 },
  rowName: { color: colors.white, fontFamily: 'Lexend-SemiBold', fontSize: fontSizes.lg },
  rowSub: { color: colors.textSecondary, fontFamily: 'Lexend', fontSize: fontSizes.sm },
  rowBest: { color: colors.white, fontFamily: 'Lexend-SemiBold', fontSize: fontSizes.sm },

  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0, 0, 0, 0.55)' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.md,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: colors.primaryDark,
  },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: 'rgba(255, 255, 255, 0.3)' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  sheetName: { color: colors.white, fontFamily: 'Lexend-Bold', fontSize: fontSizes.xl },
  stage: { borderRadius: 16, overflow: 'hidden', backgroundColor: 'rgba(0, 0, 0, 0.35)' },
  ask: { color: colors.white, fontFamily: 'Lexend-Medium', fontSize: fontSizes.md, textAlign: 'center' },
  chips: { gap: spacing.sm, paddingVertical: 2 },
  chip: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  chipText: { color: colors.white, fontFamily: 'Lexend-Medium', fontSize: fontSizes.sm },
  actions: { gap: spacing.md },
  play: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
    borderRadius: 16,
  },
  playText: { color: colors.white, fontFamily: 'Lexend-Bold', fontSize: fontSizes.lg },
  option: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  optionText: { color: colors.white, fontFamily: 'Lexend-Medium', fontSize: fontSizes.md },
});
