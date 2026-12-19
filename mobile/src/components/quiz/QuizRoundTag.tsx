/**
 * A quiz round's tag in the round list of a game replay: what the round showed
 * (flag, outline or text) and its answer. Mirrors web's renderQuizTag
 * (components/roundOverScreen.js). Null for Street View rounds.
 */
import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import Svg, { Path } from 'react-native-svg';
import shapesData from '@modes/shapes.json';
import { QUIZ_LANGUAGE_BY_ID } from '@shared/modes/data/languages';
import { flagSrc, quizOf } from '@shared/modes/client';
import { colors } from '../../shared';
import { nameFromCode } from '../../shared/data/countryHelpers';
import { fontSizes } from '../../styles/theme';
import { GAME_HUD_MAX_FONT_MULT } from '../../styles/webType';

type Shape = { d: string; viewBox: string };
const SHAPES = (shapesData as { shapes: Record<string, Shape> }).shapes;

export interface QuizRoundInfo {
  mode?: string;
  country?: string;
  lang?: string;
  text?: string;
}

export default function QuizRoundTag({ round, lang }: { round: QuizRoundInfo; lang: string }) {
  const quiz = quizOf(round.mode);
  if (!quiz) return null;
  const shape = quiz.stimulus === 'outline' && round.country ? SHAPES[round.country] : null;
  const answer = quiz.target === 'language'
    ? (QUIZ_LANGUAGE_BY_ID[round.lang ?? '']?.name ?? round.lang)
    : nameFromCode(round.country, lang);
  return (
    <View style={styles.tag}>
      {quiz.stimulus === 'flag' && round.country && (
        <Image source={{ uri: flagSrc(round.country, 40) }} style={styles.thumb} contentFit="contain" />
      )}
      {shape && (
        <Svg width={28} height={28} viewBox={shape.viewBox}>
          <Path d={shape.d} fill={colors.white} fillRule="evenodd" />
        </Svg>
      )}
      {quiz.stimulus === 'text' && !!round.text && (
        <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.text} numberOfLines={1}>
          {round.text.slice(0, 24)}
        </Text>
      )}
      <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.answer} numberOfLines={1}>
        {answer}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tag: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1, minWidth: 0 },
  thumb: { width: 28, height: 28, borderRadius: 4 },
  text: { color: colors.white, fontSize: fontSizes.xs, fontFamily: 'Lexend', maxWidth: 120 },
  answer: { color: colors.white, fontSize: fontSizes.sm, fontFamily: 'Lexend', flexShrink: 1 },
});
