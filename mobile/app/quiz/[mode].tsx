/**
 * One quiz run (Countries, Shapes, Capitals, Languages, ...): web's round
 * screens in QuizWebView. This screen keeps what a run leaves behind: the best
 * score, the storeGame save for a signed-in player, the ad between runs.
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, BackHandler, StyleSheet, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { bestId, type QuizRunBody } from '@shared/modes/run';
import { defaultRegion, quizOf } from '@shared/modes/client';
import QuizWebView from '../../src/components/quiz/QuizWebView';
import BackButton from '../../src/components/ui/BackButton';
import { colors, t } from '../../src/shared';
import { api } from '../../src/services/api';
import { markGameFinished, runGameInterstitial } from '../../src/services/ads';
import { readBests, saveBest, type QuizBests } from '../../src/services/quizStore';
import { useAuthStore } from '../../src/store/authStore';

export default function QuizRunScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const [focused, setFocused] = useState(() => navigation.isFocused());
  const insets = useSafeAreaInsets();
  const { mode, region, islands } = useLocalSearchParams<{ mode: string; region?: string; islands?: string }>();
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
      router.back();
      return;
    }
    Alert.alert(t('leaveGameTitle'), t('leaveGameMessage'), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('leaveGameConfirm'), style: 'destructive', onPress: () => router.back() },
    ]);
  }, [router, ended]);

  useFocusEffect(useCallback(() => {
    setFocused(true);
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      leave();
      return true;
    });
    return () => { sub.remove(); setFocused(false); };
  }, [leave]));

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

  const onExit = useCallback(() => router.back(), [router]);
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

  // An unknown mode (a bad link) still gets the way back.
  const known = !!mode && !!quizOf(mode);

  return (
    <View style={styles.fill}>
      {focused && known && bests && (
        <QuizWebView
          mode={mode}
          region={region || defaultRegion(mode)}
          islands={islands === '1'}
          bests={bests}
          onBest={onBest}
          onRun={onRun}
          onRunEnd={onRunEnd}
          onPlayAgain={onPlayAgain}
          onExit={onExit}
          onReady={onReady}
        />
      )}
      {/* In the band the kit keeps clear above its cards for the host's navbar. */}
      <BackButton onPress={known ? leave : onExit} style={[styles.back, { top: insets.top + 8, left: insets.left + 12 }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.black },
  back: { position: 'absolute' },
});
