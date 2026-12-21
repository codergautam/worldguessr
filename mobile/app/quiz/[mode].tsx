/**
 * One quiz run (Countries, Shapes, Capitals, States, ...): web's round
 * screens in QuizWebView. This screen keeps what a run leaves behind: the best
 * score, the storeGame save for a signed-in player, the ad between runs.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Redirect, useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { bestId, quizPreview, type QuizRunBody } from '@shared/modes/run';
import { useQuizCountry } from '../../src/components/quiz/useQuizCountry';
import { useSoloPresence } from '../../src/hooks/useWebSocket';
import { defaultRegion, playChoice, quizOf } from '@shared/modes/client';
import AccountSelectSheet from '../../src/components/auth/AccountSelectSheet';
import QuizWebView, { type ReportPlacement } from '../../src/components/quiz/QuizWebView';
import BackButton from '../../src/components/ui/BackButton';
import SiteBackground from '../../src/components/SiteBackground';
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
  const [playing, setPlaying] = useState(false);
  useSoloPresence(playing);
  const onExit = useCallback(() => router.back(), [router]);
  const exit = hub?.exit ?? onExit;
  const countryCode = useQuizCountry();
  const secret = useAuthStore((s) => s.secret);
  const [bests, setBests] = useState<QuizBests | null>(null);

  useEffect(() => {
    readBests().then(setBests);
  }, []);

  // A solo run has nothing to lose: the X and Android back leave without asking.
  useFocusEffect(useCallback(() => {
    setActive(true);
    if (standby) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      exit();
      return true;
    });
    return () => { sub.remove(); setActive(false); };
  }, [exit, standby]));

  const savedRuns = useRef(0);
  const onRun = useCallback((body: QuizRunBody) => {
    if (!secret || !navigation.isFocused()) return;
    const before = useAuthStore.getState().user;
    const savedBefore = savedRuns.current;
    // Match api/storeGame.js. Races send finds instead of scored rounds.
    const { race } = body;
    const earned = race
      ? race.first * 10 + (race.count - race.first) * 4
      : body.rounds.reduce((sum, r) => sum + Math.min(20, Math.floor((r.points || 0) / 50)), 0);
    const xp = Math.min(500, earned);
    return api.storeGame(secret, body)
      .then(({ success, rank }) => {
        const auth = useAuthStore.getState();
        if (!success || auth.secret !== secret) return;
        // A profile refresh can see the save before its rank arrives. Exclude
        // other runs that finished saving in the meantime (Play Again).
        const otherRuns = savedRuns.current - savedBefore;
        savedRuns.current++;
        if (before && auth.user && auth.user.totalGamesPlayed > before.totalGamesPlayed + otherRuns &&
            auth.user.totalXp >= before.totalXp + xp) return rank ?? null;
        auth.applyGameResult({ xp, gamesPlayed: 1 });
        // null is a confirmed save without a placement. undefined means no confirmation.
        return rank ?? null;
      })
      .catch(() => undefined);
  }, [navigation, secret]);

  // Keep the guest's full run here until they explicitly sign in from its result.
  const pending = useRef<{ body: QuizRunBody; report: ReportPlacement } | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const username = useAuthStore(s => s.user?.username);
  const onPreview = (body: QuizRunBody, report: ReportPlacement) => {
    if (!navigation.isFocused()) return;
    const run = { body, report };
    pending.current = run;
    api.quizPreview(quizPreview(body)).then(({ rank }) => {
      if (pending.current === run) report(rank ?? undefined, true);
    }).catch(() => {
      if (pending.current === run) report(undefined, true, 'quizTopError');
    });
  };

  useEffect(() => {
    const run = pending.current;
    if (!claiming || !secret || !username || !run || !active) return;
    pending.current = null;
    setClaiming(false);
    run.report(undefined, false, 'loading');
    onRun(run.body)?.then(rank => {
      if (rank) run.report(rank);
      else run.report(undefined, false, rank === null ? 'quizClaimSaved' : 'quizClaimFailed');
    });
  }, [claiming, secret, username, active, onRun]);

  // A new best is saved and kept in this screen too, so a page that the OS
  // reloads gets the new record, not the one read at mount.
  const onBest = useCallback((m: string, total: number, board?: string) => {
    if (!navigation.isFocused()) return;
    saveBest(m, total, board);
    setBests((b) => (b ? { ...b, [bestId(m, board)]: total } : b));
  }, [navigation]);

  const onRunEnd = useCallback(() => {
    if (!navigation.isFocused()) return;
    setPlaying(false);
    markGameFinished();
  }, [navigation]);
  const onPlayAgain = useCallback(() => {
    if (!navigation.isFocused()) return Promise.resolve();
    pending.current = null;
    setClaiming(false);
    return runGameInterstitial('singleplayer').finally(() => {
      if (navigation.isFocused()) setPlaying(true);
    });
  }, [navigation]);

  if (!quizOf(mode)?.enabled) return <Redirect href="/quiz" />;
  const choice = playChoice(mode, region ?? defaultRegion(mode, countryCode), hub?.islands ?? (params.islands === '1'));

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
          onReady={() => { pending.current = null; setClaiming(false); setPlaying(true); }}
          onBest={onBest}
          onRun={onRun}
          onPreview={secret ? undefined : onPreview}
          onRetryPreview={() => {
            const run = pending.current;
            if (!run) return;
            run.report(undefined, true, 'loading');
            onPreview(run.body, run.report);
          }}
          onClaim={() => {
            if (!pending.current) return;
            setLoginOpen(!secret);
            setClaiming(true);
          }}
          onRunEnd={onRunEnd}
          onPlayAgain={onPlayAgain}
          onExit={exit}
        />
      )}
      {/* The sheet closes itself after the new email account's welcome finishes. */}
      <AccountSelectSheet visible={loginOpen} onClose={() => {
        setLoginOpen(false);
        if (!useAuthStore.getState().secret) setClaiming(false);
      }} />
      {/* In the band the kit keeps clear above its cards for the host's navbar. */}
      <BackButton onPress={exit} style={[styles.back, { top: insets.top + 8, left: insets.left + 12 }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  dim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,.5)' },
  back: { position: 'absolute' },
});
