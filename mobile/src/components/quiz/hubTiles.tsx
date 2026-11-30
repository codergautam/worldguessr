/**
 * What the quiz hub shows for a mode: the small tile on its row and the
 * preview in its sheet. One renderer per STIMULUS KIND (a flag, an outline,
 * text), fed by the mode's own rounds, so a new mode of a known kind needs
 * nothing here. test/mobileQuizHub.test.js fails when an enabled mode's kind
 * has no renderer.
 */
import { useEffect, useMemo, useState, type ComponentProps, type ComponentType } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import Svg, { Path } from 'react-native-svg';
import Ionicons from '@expo/vector-icons/Ionicons';
import shapesData from '@modes/shapes.json';
import { generateRounds } from '@shared/modes/rounds';
import { flagSrc, quizOf } from '@shared/modes/client';
import { colors } from '../../shared';
import { GAME_HUD_MAX_FONT_MULT } from '../../styles/webType';

type Round = { country: string; text?: string };
type Shape = { d: string; viewBox: string };
const SHAPES = (shapesData as { shapes: Record<string, Shape> }).shapes;

// A preview shows a new round this often while its sheet is open.
const STEP_MS = 2600;

function Flag({ round, size }: { round: Round; size: number }) {
  return (
    <Image
      source={{ uri: flagSrc(round.country, size > 80 ? 320 : 160) }}
      style={{ width: size * 1.5, height: size, borderRadius: Math.max(3, size * 0.06) }}
      contentFit="cover"
      transition={200}
    />
  );
}

function Outline({ round, size }: { round: Round; size: number }) {
  const shape = SHAPES[round.country];
  if (!shape) return null;
  return (
    <Svg width={size} height={size} viewBox={shape.viewBox}>
      <Path d={shape.d} fill={colors.white} fillRule="evenodd" />
    </Svg>
  );
}

function Sample({ round, size }: { round: Round; size: number }) {
  return (
    <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.sample, { fontSize: Math.max(15, size * 0.2) }]} numberOfLines={3} adjustsFontSizeToFit>
      {round.text}
    </Text>
  );
}

// Text has no picture small enough for a row; its tile is a glyph.
const VIEWS: Record<string, { Stimulus: ComponentType<{ round: Round; size: number }>; glyph?: ComponentProps<typeof Ionicons>['name'] }> = {
  flag: { Stimulus: Flag },
  outline: { Stimulus: Outline },
  text: { Stimulus: Sample, glyph: 'text-outline' },
};
export const HUB_STIMULI = Object.keys(VIEWS);

function roundsFor(mode: string, region: string, count: number): Round[] {
  const spec = quizOf(mode);
  try {
    return generateRounds({ mode, count, region: spec?.supportsRegion ? region : 'all' }) as Round[];
  } catch {
    return [];
  }
}

// One picture per mode for the session, so its row and its sheet show the same.
const tileRounds: Record<string, Round | undefined> = {};

/** The mode's tile: its first round of the session, or its glyph. */
export function HubTile({ mode, size }: { mode: string; size: number }) {
  const view = VIEWS[quizOf(mode)?.stimulus ?? ''];
  const round = (tileRounds[mode] ??= roundsFor(mode, 'all', 1)[0]);
  if (view?.glyph || !view || !round) {
    return <Ionicons name={view?.glyph ?? 'grid-outline'} size={size * 0.6} color={colors.white} />;
  }
  return <view.Stimulus round={round} size={size * 0.62} />;
}

/** The sheet's preview: the mode's rounds for the region, one after another while `on`. */
export function HubPreview({ mode, region, on, size }: { mode: string; region: string; on: boolean; size: number }) {
  const view = VIEWS[quizOf(mode)?.stimulus ?? ''];
  const rounds = useMemo(() => roundsFor(mode, region, 8), [mode, region]);
  const [i, setI] = useState(0);
  useEffect(() => {
    setI(0);
    if (!on || rounds.length < 2) return undefined;
    const timer = setInterval(() => setI((n) => (n + 1) % rounds.length), STEP_MS);
    return () => clearInterval(timer);
  }, [on, rounds]);
  const round = rounds[i];
  return <View style={[styles.preview, { height: size }]}>{view && round ? <view.Stimulus round={round} size={size * 0.72} /> : null}</View>;
}

const styles = StyleSheet.create({
  preview: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  sample: { color: colors.white, fontFamily: 'Lexend-Medium', textAlign: 'center' },
});
