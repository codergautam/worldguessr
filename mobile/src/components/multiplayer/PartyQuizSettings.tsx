import { useMemo, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { DEFAULT_MODE, NO_TIMER_SECONDS } from '@shared/modes/catalog';
import { defaultRegion, islandOption, manyRegions, MODE_LABEL_KEYS, quizOf, regionLabel, regionsOf } from '@shared/modes/client';
import { partyQuizLabels, partyQuizOf, resolveQuizOptions, type QuizPreference } from '@shared/modes/party';
import CountryFlag from '../CountryFlag';
import { partyMapCountry, partyMapImage, partyQuizImage } from '@shared/game/partyMapImage';
import { ASSET_BASE_URL } from '../../constants/config';
import { colors, getCurrentLanguage, t } from '../../shared';
import { nameFromCode } from '../../shared/data/countryHelpers';
import type { GameData } from '../../store/multiplayerStore';
import { Pressable } from '../ui/SfxPressable';
import { SmallNationsDialog } from '../quiz/SmallNationsInfo';
import { OptionDropdown, PartyTimerStepper, type PartyField } from '../game/MapSelectorModal';

const quizThumbnails = require.context('../../../../public/modes/party', false, /\.png$/);

export function quizThumbnail(mode: string, region?: string) {
  return quizThumbnails(`./${partyQuizImage(mode, region)}`);
}

function PartyFlag({ countryCode, size }: { countryCode: string; size: number }) {
  const [ratio, setRatio] = useState(1.5);
  const width = size * 1.5;
  return (
    <View style={{ width, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <CountryFlag countryCode={countryCode} size={size}
        onLoad={({ nativeEvent: { source } }) => setRatio(source.width / source.height)}
        style={{ width: Math.min(width, size * ratio), height: Math.min(size, width / ratio), borderRadius: 8, resizeMode: 'contain' }} />
    </View>
  );
}

export function PartyGameArtwork({ mode, map, region, size = 42 }: { mode: string; map?: string; region?: string; size?: number }) {
  const quiz = quizOf(mode);
  const uri = ASSET_BASE_URL + partyMapImage(map);
  const [failed, setFailed] = useState<string>();
  const country = !quiz && partyMapCountry(map);
  if (country) return <PartyFlag key={country} countryCode={country} size={size} />;
  const source = quiz ? quizThumbnail(quiz.id, region)
    : !map ? require('../../../assets/street1.jpg')
    : map === 'all' ? require('../../../assets/world-tile.jpg')
    : failed === uri ? require('../../../assets/street2.jpg') : { uri };
  return (
    <View style={[styles.artwork, { width: Math.round(size * 1.3), height: size }]}>
      <Image alt="" source={source} onError={quiz ? undefined : () => setFailed(uri)}
        style={{ width: '100%', height: '100%' }} resizeMode="cover" />
    </View>
  );
}

export function partyGameLabel(mode: string) {
  return t(mode === DEFAULT_MODE ? 'quizStreetView' : MODE_LABEL_KEYS[mode]);
}

export function partyRegionLabel(mode: string, region: string) {
  return regionLabel(mode, region, { t, countryName: (code) => nameFromCode(code, getCurrentLanguage()) });
}

export function readQuizDraft(game: GameData, mode: string, countryCode?: string | null) {
  const saved = game.partyPreferences?.[mode] as QuizPreference | undefined;
  const patch = game.mode === mode && game.region ? {
    mode, region: game.region, islands: game.islands, lengthChoice: game.lengthChoice,
    timePerRound: partyQuizOf(mode)?.race ? undefined : Math.round(game.timePerRound / 1000),
  } : { mode, region: saved?.region ?? defaultRegion(mode, countryCode) };
  return resolveQuizOptions(saved, patch).preference ?? resolveQuizOptions(undefined, { mode }).preference;
}

export function PartyQuizOptions({ draft, onChange, initialField, countryCode }: { countryCode?: string | null; initialField?: PartyField; draft: QuizPreference; onChange: (draft: QuizPreference) => void }) {
  const { mode } = draft;
  const spec = partyQuizOf(mode);
  const [smallInfoOpen, setSmallInfoOpen] = useState(false);
  const [regionOpen, setRegionOpen] = useState(initialField === 'region');
  const resolved = useMemo(() => resolveQuizOptions(draft, { mode }), [draft, mode]);
  if (!spec || !resolved.active) return null;
  const { active, lengths } = resolved;
  const labels = partyQuizLabels(t, mode, active.region);
  const count = active.raceCount ?? active.rounds;
  const regionLabelText = t(manyRegions(mode) ? 'country' : 'quizRegion');
  const chooseRegion = (region: string) => {
    onChange({ ...draft, region });
    setRegionOpen(false);
  };

  return (
    <View style={styles.options}>
      {spec.pool !== 'board' && <View style={styles.row}>
        <Text style={styles.label}>{labels.label}</Text>
        <View style={styles.choices}>{lengths.map(({ count: value, choice }) => (
          <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: value === count }}
            style={[styles.choice, value === count && styles.selected]}
            onPress={() => { if (value !== count) onChange({ ...draft, lengthChoice: choice }); }}>
            <Text style={styles.choiceText}>{labels.option(value, resolved.eligible)}</Text>
          </Pressable>
        ))}</View>
      </View>}
      {islandOption(mode, draft.region) && (
        <View style={styles.islands}>
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: draft.worldIslands }} style={styles.islands}
            onPress={() => onChange({ ...draft, worldIslands: !draft.worldIslands })}>
            <Ionicons name={draft.worldIslands ? 'checkbox' : 'square-outline'} color="#fff" size={16} />
            <Text style={styles.label}>{t('quizIslands')}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={t('quizSmallNationsTitle')}
            style={styles.infoButton} onPress={() => setSmallInfoOpen(true)}>
            <Ionicons name="information-circle-outline" size={19} color={colors.textSecondary} />
          </Pressable>
          {smallInfoOpen && <SmallNationsDialog onClose={() => setSmallInfoOpen(false)} />}
        </View>
      )}
      {!spec.race && <PartyTimerStepper seconds={draft.seconds ?? 30} onChange={(seconds) => onChange({ ...draft, seconds })} />}
      {spec.supportsRegion && (
        <OptionDropdown
          label={regionLabelText}
          value={draft.region}
          options={regionsOf(mode, countryCode).map((region) => ({ key: region, label: partyRegionLabel(mode, region) }))}
          open={regionOpen}
          onToggle={() => setRegionOpen((open) => !open)}
          onSelect={chooseRegion}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  artwork: { borderRadius: 8, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  options: { gap: 1 },
  islands: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 30 },
  infoButton: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  row: { minHeight: 40, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', alignContent: 'center', justifyContent: 'space-between', gap: 6 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginLeft: 'auto', maxWidth: '100%', padding: 2, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.22)' },
  choice: { minWidth: 36, minHeight: 33, paddingHorizontal: 6, justifyContent: 'center', borderRadius: 8 },
  choiceText: { color: colors.white, fontFamily: 'Lexend-Medium', fontSize: 15, textAlign: 'center' },
  selected: { backgroundColor: colors.primary },
  label: { color: '#fff', fontFamily: 'Lexend-Medium', fontSize: 15 },
});
