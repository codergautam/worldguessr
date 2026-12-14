import { useMemo, useState } from 'react';
import { Image, StyleSheet, Switch, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { DEFAULT_MODE, NO_TIMER_SECONDS, usesPanorama } from '@shared/modes/catalog';
import { islandOption, manyRegions, MODE_LABEL_KEYS, quizOf, regionLabel, regionsOf } from '@shared/modes/client';
import { resolveQuizOptions, type QuizPreference } from '@shared/modes/party';
import { partyMapImage } from '@shared/game/partyMapImage';
import { ASSET_BASE_URL } from '../../constants/config';
import { colors, getCurrentLanguage, t } from '../../shared';
import { nameFromCode } from '../../shared/data/countryHelpers';
import type { GameData } from '../../store/multiplayerStore';
import { Pressable } from '../ui/SfxPressable';
import { HubTile } from '../quiz/hubTiles';
import { PartyTimerStepper } from '../game/MapSelectorModal';

export function PartyGameArtwork({ mode, map, size = 42 }: { mode: string; map?: string; size?: number }) {
  const panorama = usesPanorama(mode);
  const [offline, setOffline] = useState(false);
  return (
    <View style={[styles.artwork, { width: size, height: size }, panorama && map === 'all' && { borderRadius: size / 2 }, !panorama && size >= 40 && styles.artworkPlate]}>
      {panorama ? (
        <Image alt="" source={offline ? require('../../../assets/street2.jpg') : { uri: ASSET_BASE_URL + partyMapImage(map) }}
          onError={() => setOffline(true)} style={StyleSheet.absoluteFillObject} resizeMode="cover" />
      ) : <HubTile mode={mode} size={size * (size < 40 ? 0.9 : 0.58)} color={colors.white} />}
    </View>
  );
}

export function partyGameLabel(mode: string) {
  return t(mode === DEFAULT_MODE ? 'quizStreetView' : MODE_LABEL_KEYS[mode]);
}

export function partyRegionLabel(mode: string, region: string) {
  return regionLabel(mode, region, { t, countryName: (code) => nameFromCode(code, getCurrentLanguage()) });
}

export function readQuizDraft(game: GameData, mode: string) {
  const saved = game.partyPreferences?.[mode] as QuizPreference | undefined;
  const patch = game.mode === mode && game.region ? {
    mode, region: game.region, islands: game.islands, lengthChoice: game.lengthChoice,
    timePerRound: quizOf(mode)?.race ? undefined : Math.round(game.timePerRound / 1000),
  } : { mode };
  return resolveQuizOptions(saved, patch).preference ?? resolveQuizOptions(undefined, { mode }).preference;
}

export function PartyQuizOptions({ draft, onChange }: { draft: QuizPreference; onChange: (draft: QuizPreference) => void }) {
  const { mode } = draft;
  const spec = quizOf(mode);
  const [regionOpen, setRegionOpen] = useState(false);
  const resolved = useMemo(() => resolveQuizOptions(draft, { mode }), [draft, mode]);
  if (!spec || !resolved.active) return null;
  const { active, lengths } = resolved;
  const count = active.raceCount ?? active.rounds;
  const regionLabelText = t(manyRegions(mode) ? 'country' : 'quizRegion');
  const selectedRegion = partyRegionLabel(mode, draft.region);
  const chooseRegion = (region: string) => {
    onChange({ ...draft, region });
    setRegionOpen(false);
  };

  return (
    <View style={styles.options}>
      {spec.supportsRegion && (
        <>
          <Pressable style={styles.row} accessibilityRole="button" accessibilityLabel={regionLabelText}
            accessibilityValue={{ text: selectedRegion }} accessibilityState={{ expanded: regionOpen }}
            onPress={() => setRegionOpen((open) => !open)}>
            <Text style={styles.label}>{regionLabelText}</Text>
            <Text numberOfLines={2} style={[styles.text, styles.regionValue]}>{selectedRegion}</Text>
            <Ionicons name={regionOpen ? 'chevron-up' : 'chevron-down'} size={17} color={colors.white} />
          </Pressable>
          {regionOpen && <View style={styles.regionList}>{regionsOf(mode).map((region) => (
            <Pressable key={region} accessibilityRole="button" accessibilityState={{ selected: region === draft.region }}
              style={styles.regionChoice} onPress={() => chooseRegion(region)}>
              <Text style={styles.text}>{partyRegionLabel(mode, region)}</Text>
              {region === draft.region && <Ionicons name="checkmark" size={17} color="#66d379" />}
            </Pressable>
          ))}</View>}
        </>
      )}
      {islandOption(mode, draft.region) && <View style={styles.row}>
        <Text style={styles.text}>{t('quizIslands')}</Text>
        <Switch accessibilityLabel={t('quizIslands')} value={draft.worldIslands} onValueChange={(worldIslands) => onChange({ ...draft, worldIslands })}
          trackColor={{ false: 'rgba(255,255,255,0.2)', true: '#4CAF50' }} thumbColor="#fff" />
      </View>}
      <View style={styles.row}>
        <Text style={styles.label}>{t(spec.race ? 'quizFindCount' : 'quizQuestions')}</Text>
        <View style={styles.choices}>{lengths.map(({ count: value, choice }) => (
          <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: value === count }}
            style={[styles.choice, value === count && styles.selected]}
            onPress={() => { if (value !== count) onChange({ ...draft, lengthChoice: choice }); }}>
            <Text style={styles.choiceText}>{choice === 'all' ? t('quizAllCount', { count: value }) : value}</Text>
          </Pressable>
        ))}</View>
      </View>
      {!spec.race && <PartyTimerStepper seconds={draft.seconds ?? 30} onChange={(seconds) => onChange({ ...draft, seconds })} />}
    </View>
  );
}

const styles = StyleSheet.create({
  artwork: { borderRadius: 10, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  artworkPlate: { backgroundColor: 'rgba(255,255,255,0.09)' },
  options: { gap: 2 },
  row: { minHeight: 44, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', alignContent: 'center', justifyContent: 'space-between', gap: 6 },
  regionValue: { flex: 1, textAlign: 'right' },
  regionList: { borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.045)', paddingHorizontal: 10 },
  regionChoice: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginLeft: 'auto', maxWidth: '100%', padding: 2, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.22)' },
  choice: { minWidth: 36, minHeight: 44, paddingHorizontal: 8, justifyContent: 'center', borderRadius: 8 },
  choiceText: { color: colors.white, fontFamily: 'Lexend-Medium', fontSize: 14, textAlign: 'center' },
  selected: { backgroundColor: colors.primary },
  label: { color: colors.textSecondary, fontFamily: 'Lexend', fontSize: 13 },
  text: { color: colors.white, fontFamily: 'Lexend-Medium', fontSize: 15, flexShrink: 1 },
});
