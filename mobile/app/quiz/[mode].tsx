/**
 * One quiz run (Countries, Shapes, Capitals, States, ...): web's round
 * screens in QuizWebView. This screen keeps what a run leaves behind: the best
 * score, the storeGame save for a signed-in player, the ad between runs.
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, BackHandler, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Redirect, useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { bestId, type QuizRunBody } from '@shared/modes/run';
import { playChoice, quizOf } from '@shared/modes/client';
import QuizWebView from '../../src/components/quiz/QuizWebView';
import BackButton from '../../src/components/ui/BackButton';
import SiteBackground from '../../src/components/SiteBackground';
import { t } from '../../src/shared';
import { api } from '../../src/services/api';
import { markGameFinished, runGameInterstitial } from '../../src/services/ads';
import { readBests, saveBest, type QuizBests } from '../../src/services/quizStore';
import { useAuthStore } from '../../src/store/authStore';

// `veil`: the hub lays this gradient over its dim in its column layouts; the
// run repeats it so fading in over the hub never brightens the photo.
type HubRun = { mode: string; region: string; islands: boolean; standby: boolean; veil: boolean; exit: () => void };
export const QUIZ_HUB_VEIL = ['rgba(0, 0, 0, 0.45)', 'rgba(0, 0, 0, 0.6)'] as const;

export default function QuizRunScreen({ hub }: { hub?: HubRun } = {}) {
  const router = useRouter();
  const navigation = useNavigation();
  const [active, setActive] = useState(navigation.isFocused());
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ mode: string; region?: string; islands?: string }>();
  const { mode, region } = hub ?? params;
  const standby = !!hub?.standby;
  const onExit = useCallback(() => router.back(), [router]);
  const exit = hub?.exit ?? onExit;
  const secret = useAuthStore((s) => s.secret);
  const [bests, setBests] = useState<QuizBests | null>(null);

  useEffect(() => {
    readBests().then(setBests);
  }, []);

  // A run that has ended has nothing to lose: the X and Android back leave
  // without asking. Play again or a reloaded page starts a run again.
  const [ended, setEnded] = useState(false);

  const leave = useCallback(() => {
    if (ended) {
      exit();
      return;
    }
    Alert.alert(t('leaveGameTitle'), t('leaveGameMessage'), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('leaveGameConfirm'), style: 'destructive', onPress: exit },
    ]);
  }, [exit, ended]);

  useFocusEffect(useCallback(() => {
    setActive(true);
    if (standby) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      leave();
      return true;
    });
    return () => { sub.remove(); setActive(false); };
  }, [leave, standby]));

  const onRun = useCallback((body: QuizRunBody) => {
    if (!secret || !navigation.isFocused()) return;
    // The server's own caps (api/storeGame.js): 20 a round, 500 a game.
    const xp = Math.min(500, body.rounds.reduce((sum, r) => sum + Math.min(20, Math.floor((r.points || 0) / 50)), 0));
    api.storeGame(secret, body)
      .then(() => useAuthStore.getState().applyGameResult({ xp, gamesPlayed: 1 }))
      .catch(() => {});
  }, [navigation, secret]);

  // A new best is saved and kept in this screen too, so a page that the OS
  // reloads gets the new record, not the one read at mount.
  const onBest = useCallback((m: string, total: number, board?: string) => {
    if (!navigation.isFocused()) return;
    saveBest(m, total, board);
    setBests((b) => (b ? { ...b, [bestId(m, board)]: total } : b));
  }, [navigation]);

  const onRunEnd = useCallback(() => {
    if (!navigation.isFocused()) return;
    setEnded(true);
    markGameFinished();
  }, [navigation]);
  const onPlayAgain = useCallback(() => {
    if (!navigation.isFocused()) return Promise.resolve();
    setEnded(false);
    return runGameInterstitial('singleplayer');
  }, [navigation]);
  const onReady = useCallback(() => setEnded(false), []);

  if (!quizOf(mode)?.enabled) return <Redirect href="/quiz" />;
  const choice = playChoice(mode, region ?? '', hub?.islands ?? (params.islands === '1'));

  return (
    <View style={styles.fill}>
      <SiteBackground style={StyleSheet.absoluteFill} />
      <View style={styles.dim} pointerEvents="none" />
      {hub?.veil && <LinearGradient colors={QUIZ_HUB_VEIL} style={StyleSheet.absoluteFill} pointerEvents="none" />}
      {active && (
        <QuizWebView
          mode={mode}
          region={choice.region}
          islands={choice.islands}
          bests={bests}
          standby={standby}
          onBest={onBest}
          onRun={onRun}
          onRunEnd={onRunEnd}
          onPlayAgain={onPlayAgain}
          onExit={exit}
          onReady={onReady}
        />
      )}
      {/* In the band the kit keeps clear above its cards for the host's navbar. */}
      <BackButton onPress={leave} style={[styles.back, { top: insets.top + 8, left: insets.left + 12 }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  dim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,.5)' },
  back: { position: 'absolute' },
});
