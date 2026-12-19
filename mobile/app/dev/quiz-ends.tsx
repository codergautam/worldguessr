/**
 * Dev builds only: finished party quizzes from fake data
 * (shared/dev/quizEndFixtures.js) in the real QuizWebView, plus the solo run
 * setting: short runs, or runs that open on their end screen. Open with
 * `xcrun simctl openurl booted exp+worldguessr://dev/quiz-ends`.
 */
import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { QUIZ_END_SCENARIOS, quizEndGameData } from '@shared/dev/quizEndFixtures';
import QuizWebView from '../../src/components/quiz/QuizWebView';
import SiteBackground from '../../src/components/SiteBackground';
import BackButton from '../../src/components/ui/BackButton';
import { DEV_QUIZ_SHORT_OPTIONS } from '@shared/dev/quizDevShort';
import { devQuizShort, setDevQuizShort } from '../../src/services/quizDevShort';

const SOLO = ['countries', 'shapes', 'capitals', 'states'];

export default function QuizEndsDev() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(0);
  const [host, setHost] = useState(true);
  const [run, setRun] = useState(0);
  const [short, setShort] = useState(devQuizShort());
  const [hidden, setHidden] = useState(false);
  const closeLayerRef = useRef<(() => boolean) | null>(null);
  const scenario = QUIZ_END_SCENARIOS[index];
  const party = useMemo(() => {
    const gameData = quizEndGameData(scenario.id, { host });
    return { gameData: { ...gameData, gameId: `${gameData.gameId}-${run}` }, seat: gameData.myId, timeOffset: 0, blocked: false };
  }, [scenario.id, host, run]);
  if (!__DEV__) return <Redirect href="/" />;
  const step = (by: number) => setIndex((i) => (i + by + QUIZ_END_SCENARIOS.length) % QUIZ_END_SCENARIOS.length);
  const review = () => {
    const gd = party.gameData;
    if (!gd.roundHistory?.length) return;
    router.push({
      pathname: '/game/results',
      params: {
        fromHistory: 'true', multiplayer: 'true', public: 'false', myId: gd.myId,
        totalScore: String(gd.players.find((p: { id: string }) => p.id === gd.myId)?.score ?? 0),
        rounds: JSON.stringify(gd.roundHistory), players: JSON.stringify(gd.players),
      },
    });
  };
  const button = (label: string, onPress: () => void) => (
    <Pressable key={label} onPress={onPress} style={styles.button}><Text style={styles.text}>{label}</Text></Pressable>
  );
  return (
    <View style={styles.fill}>
      <SiteBackground style={StyleSheet.absoluteFill} />
      <View style={styles.dim} pointerEvents="none" />
      <QuizWebView
        key={`${scenario.id}:${host}:${run}`}
        party={party} closeLayerRef={closeLayerRef}
        onPartyIntent={(_g, _r, pick) => { if ((pick as { type?: string })?.type === 'reviewRounds') review(); }}
        onExit={() => setRun((r) => r + 1)}
      />
      <BackButton style={[styles.back, { top: insets.top + 8, left: insets.left + 12 }]} onPress={() => router.back()} />
      {hidden ? (
        <View style={[styles.bar, { top: insets.top + 64 }]}>{button('dev', () => setHidden(false))}</View>
      ) : (
        <View style={[styles.bar, { top: insets.top + 64 }]}>
          <Text style={[styles.text, styles.label]}>{index + 1}/{QUIZ_END_SCENARIOS.length} {scenario.label}</Text>
          {button('‹', () => step(-1))}
          {button('›', () => step(1))}
          {button(host ? 'host' : 'guest', () => setHost((h) => !h))}
          {button('replay', () => setRun((r) => r + 1))}
          {button(`solo: ${short === '0' ? 'off' : short === '3' ? '3 rounds' : short}`, () => {
            const next = DEV_QUIZ_SHORT_OPTIONS[(DEV_QUIZ_SHORT_OPTIONS.indexOf(short) + 1) % DEV_QUIZ_SHORT_OPTIONS.length];
            setDevQuizShort(next);
            setShort(next);
          })}
          {SOLO.map((mode) => button(mode, () => router.push(`/quiz/${mode}`)))}
          {button('hide', () => setHidden(true))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#0a1a0c' },
  dim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,.6)' },
  back: { position: 'absolute' },
  bar: {
    position: 'absolute', left: 6, right: 6, flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center',
    padding: 6, borderRadius: 8, backgroundColor: 'rgba(0,0,0,0.8)',
  },
  label: { width: '100%' },
  button: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: '#2a3b30' },
  text: { color: '#fff', fontSize: 12 },
});
