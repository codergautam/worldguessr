/**
 * A quiz run: web's own round screens (@mapfinder/quiz-kit, the MapLibre
 * globe) in a WebView, from the bundle embed/quizEntry.jsx builds
 * (`node embed/build.mjs quiz`). Same bridge as EmbeddedMap: props go in
 * through window.__embedApply, the page posts what a run leaves behind.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import { type WebViewMessageEvent } from 'react-native-webview';
import { WebView, type WebViewHandle } from '../ui/WebView';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { quizOf } from '@shared/modes/client';
import { QUIZ_EMBED_HTML, QUIZ_HEADER, QUIZ_MAPS } from '../../generated/quizEmbedHtml';
import { INBOUND, OUTBOUND, APPLY_FN } from '@shared/embed/protocol';
import { partyQuizAnalytics, soloQuizAnalytics } from '@shared/modes/quizAnalytics';
import { devQuizShort } from '../../services/quizDevShort';
import { shareQuizResult } from '../../services/quizShare';
import { logEvent } from '../../services/analytics';
import type { QuizRunBody } from '@shared/modes/run';
import { Pressable } from '../ui/SfxPressable';
import { colors, t } from '../../shared';
import { SITE_URL } from '../../constants/config';
import { useSettingsStore } from '../../store/settingsStore';
import type { QuizBests } from '../../services/quizStore';
import { GAME_HUD_MAX_FONT_MULT } from '../../styles/webType';
import type { SavedQuizParty } from '@shared/modes/history';
import type { GameData } from '../../store/multiplayerStore';

// The page is ~4 MB of script (MapLibre and its worker); slow phones need a while.
const READY_TIMEOUT_MS = 20000;
// A party can change boards without remounting the WebView.
function quizSource(mode: string | undefined, region: string) {
  const pool = quizOf(mode)?.pool;
  const maps = !mode ? Object.values(QUIZ_MAPS).join('')
    : pool === 'board' ? QUIZ_MAPS[region]
    : QUIZ_MAPS.countries + (pool === 'shapes' ? QUIZ_MAPS.shapes : '');
  return { html: QUIZ_HEADER + maps + QUIZ_EMBED_HTML, baseUrl: SITE_URL };
}

export type ReportPlacement = (rank?: number, guest?: boolean, notice?: string) => void;

interface SoloProps {
  party?: undefined;
  mode: string;
  region: string;
  islands: boolean;
  standby: boolean;
  /** Null until local records are available. */
  bests: QuizBests | null;
  /** board: a race's board ("islands" keeps its own best). */
  onBest: (mode: string, total: number, board?: string) => void;
  onRun: (body: QuizRunBody) => Promise<number | null | undefined> | undefined;
  onPreview?: (body: QuizRunBody, report: ReportPlacement) => void;
  onRetryPreview: () => void;
  onClaim: () => void;
  onRunEnd: () => void;
  /** Play again was pressed: resolve when the run may restart (after an ad). */
  onPlayAgain: () => Promise<void>;
  onExit: () => void;
  /** A page (re)loaded and gets INIT: a new run starts. */
  onReady?: () => void;
}

interface PartyProps {
  party: SavedQuizParty | { gameData: GameData; seat: string; timeOffset: number; blocked: boolean };
  closeLayerRef: RefObject<(() => boolean) | null>;
  onPartyIntent: (gameId: string, runId: string, pick: unknown) => void;
  onExit: (gameId: string, runId: string) => void;
}

const trackParty = partyQuizAnalytics(logEvent);

export default function QuizWebView(props: SoloProps | PartyProps) {
  const { party } = props;
  const saved = party && 'history' in party.gameData ? party.gameData : null;
  const mode = props.party ? saved?.mode : props.mode;
  const region = props.party ? saved?.region ?? '' : props.region;
  const source = useMemo(() => quizSource(mode, region), [mode, region]);
  const webRef = useRef<WebViewHandle>(null);
  const [status, setStatus] = useState<'loading' | 'waiting' | 'ready' | 'failed'>('loading');
  const [slowLoad, setSlowLoad] = useState(false);
  // A retry remounts the WebView.
  const [attempt, setAttempt] = useState(0);
  const attemptRef = useRef(0);
  const readyRef = useRef(false);
  // Process deaths since the run last stayed up for 10s. A page that dies on
  // every load (READY comes before the globe is built) shows Retry instead
  // of remounting forever.
  const crashRevives = useRef(0);
  const solo = useRef<ReturnType<typeof soloQuizAnalytics> | null>(null);
  useEffect(() => {
    if (status === 'ready' && party && !('history' in party.gameData)) trackParty(party.gameData);
  }, [status, party]);
  const openLayer = useRef<{ gameId: string; runId: string } | null>(null);
  const language = useSettingsStore((s) => s.language);
  const sfxVolume = useSettingsStore((s) => s.sfxVolume);
  // The page is full screen under the native X and the system bars. The kit
  // reads env(safe-area-inset-*), which some Android WebViews report as 0.
  const { top, right, bottom, left } = useSafeAreaInsets();

  const settings = useMemo(() => ({
    lang: language, volume: sfxVolume, insets: { top, right, bottom, left },
  }), [language, sfxVolume, top, right, bottom, left]);
  const sentSettings = useRef<typeof settings | null>(null);
  const sentParty = useRef<PartyProps['party'] | undefined>(undefined);
  const latest = useRef({ props, settings });
  latest.current = { props, settings };

  const send = useCallback((msg: object) => {
    webRef.current?.injectJavaScript(`window.${APPLY_FN} && window.${APPLY_FN}(${JSON.stringify(msg)}); true;`);
  }, []);

  const closeLayerRef = props.party ? props.closeLayerRef : undefined;
  useEffect(() => {
    if (!closeLayerRef) return;
    closeLayerRef.current = () => {
      const layer = openLayer.current;
      const game = latest.current.props.party?.gameData;
      if (!readyRef.current || !layer || layer.gameId !== game?.gameId || layer.runId !== game?.runId) return false;
      send({ type: INBOUND.QUIZ_CLOSE_PARTY_LAYER, ...layer });
      return true;
    };
    return () => { closeLayerRef.current = null; };
  }, [closeLayerRef, send]);

  const fail = useCallback(() => {
    readyRef.current = false;
    openLayer.current = null;
    attemptRef.current += 1;
    setStatus('failed');
  }, []);

  useEffect(() => {
    if (status !== 'loading') return undefined;
    // Avoid flashing the spinner during the navigation fade on fast loads.
    const spinner = setTimeout(() => setSlowLoad(true), 450);
    const timer = setTimeout(fail, READY_TIMEOUT_MS);
    return () => {
      clearTimeout(spinner);
      clearTimeout(timer);
    };
  }, [status, attempt, fail]);

  // INIT already applied the settings. Repeating them on ready would fire
  // another language change during the globe's entrance.
  useEffect(() => {
    if (status !== 'ready' || !readyRef.current || (sentSettings.current === settings && sentParty.current === party)) return;
    const changes = { ...(sentSettings.current !== settings ? settings : {}), ...(sentParty.current !== party ? { party } : {}) };
    sentSettings.current = settings;
    sentParty.current = party;
    send({ type: INBOUND.UPDATE_PROPS, props: changes });
  }, [status, party, settings, send]);

  const revive = useCallback(() => {
    readyRef.current = false;
    openLayer.current = null;
    attemptRef.current += 1;
    setAttempt(attemptRef.current);
    setSlowLoad(false);
    setStatus('loading');
  }, []);

  useEffect(() => {
    // 'waiting' covers the hub's standby page, which never reaches 'ready'.
    if (status !== 'ready' && status !== 'waiting') return undefined;
    const t = setTimeout(() => { crashRevives.current = 0; }, 10000);
    return () => clearTimeout(t);
  }, [status, attempt]);

  const onProcessGone = useCallback(() => {
    crashRevives.current += 1;
    if (crashRevives.current > 2) fail();
    else revive();
  }, [fail, revive]);

  // Standby lets the kit prepare its map with the clock and inputs stopped.
  const standby = !props.party && props.standby;
  const canStart = !!props.party || props.bests !== null;
  useEffect(() => {
    if (status !== 'waiting' || !canStart || readyRef.current || attempt !== attemptRef.current) return;
    const { props: current, settings: liveSettings } = latest.current;
    sentSettings.current = liveSettings;
    sentParty.current = current.party;
    const init = current.party
      ? { party: current.party }
      : { mode: current.mode, region: current.region, islands: current.islands, bests: current.bests, standby, devShort: devQuizShort() };
    send({ type: INBOUND.INIT, props: { ...init, ...liveSettings } });
    if (standby) return;
    readyRef.current = true;
    if (!current.party) {
      solo.current = soloQuizAnalytics(logEvent, current);
      solo.current.start();
      current.onReady?.();
    }
    setStatus('ready');
  }, [status, canStart, standby, attempt, send]);

  const onMessage = useCallback((e: WebViewMessageEvent) => {
    if (attempt !== attemptRef.current) return;
    let msg: any;
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    const { props: current } = latest.current;
    if (msg?.type === OUTBOUND.READY) {
      if (readyRef.current) return;
      setStatus('waiting');
      return;
    }
    if (!readyRef.current) return;
    if (current.party) {
      const game = current.party.gameData;
      if (typeof msg?.gameId !== 'string' || msg.gameId !== game.gameId || typeof msg.runId !== 'string' || msg.runId !== game.runId) return;
      if (msg.type === OUTBOUND.QUIZ_PARTY_INTENT) current.onPartyIntent(msg.gameId, msg.runId, msg.pick);
      if (msg.type === OUTBOUND.QUIZ_EXIT) current.onExit(msg.gameId, msg.runId);
      if (msg.type === OUTBOUND.QUIZ_PARTY_LAYER && typeof msg.open === 'boolean') {
        openLayer.current = msg.open ? { gameId: msg.gameId, runId: msg.runId } : null;
      }
      return;
    }
    const { onBest, onRun, onRunEnd, onPlayAgain, onExit } = current;
    switch (msg?.type) {
      case OUTBOUND.QUIZ_BEST:
        if (typeof msg.mode === 'string' && typeof msg.total === 'number') onBest(msg.mode, msg.total, typeof msg.board === 'string' ? msg.board : undefined);
        break;
      case OUTBOUND.QUIZ_RUN:
        if (msg.body && Array.isArray(msg.body.rounds)) {
          const report: ReportPlacement = (rank, guest, notice) => {
            if (attempt !== attemptRef.current || !readyRef.current) return;
            send({ type: INBOUND.UPDATE_PROPS, props: { placement: { id: msg.id, rank, guest, notice } } });
          };
          if (current.onPreview) current.onPreview(msg.body, report);
          else onRun(msg.body)?.then(rank => report(rank ?? undefined));
        }
        break;
      case OUTBOUND.QUIZ_RETRY_PREVIEW:
        current.onRetryPreview();
        break;
      case OUTBOUND.QUIZ_CLAIM:
        current.onClaim();
        break;
      case OUTBOUND.QUIZ_RUN_END:
        solo.current?.finish();
        onRunEnd();
        break;
      case OUTBOUND.QUIZ_SHARE:
        if (typeof msg.message === 'string') shareQuizResult(msg.message, msg.image, msg.title).catch(() => {});
        break;
      case OUTBOUND.QUIZ_PLAY_AGAIN:
        onPlayAgain().catch(() => {}).then(() => {
          if (attempt !== attemptRef.current || !readyRef.current || !webRef.current) return;
          send({ type: INBOUND.QUIZ_RESUME });
          solo.current?.replay();
        });
        break;
      case OUTBOUND.QUIZ_EXIT:
        onExit();
        break;
    }
  }, [attempt, send]);

  if (status === 'failed') {
    return (
      <View style={styles.center}>
        <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.failText}>{t('error')}</Text>
        <Pressable
          style={styles.retry}
          onPress={() => { crashRevives.current = 0; revive(); }}
        >
          <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.retryText}>{t('retry')}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.fill}>
      <WebView
        key={attempt}
        ref={webRef}
        // A real https origin for the page (its blob worker, storage and fetches).
        source={source}
        originWhitelist={['*']}
        onMessage={onMessage}
        onError={() => { if (attempt === attemptRef.current) fail(); }}
        // The OS killed the page's process (WebGL in the background, low
        // memory): load it again; the new page gets INIT and starts a new run.
        onContentProcessDidTerminate={() => { if (attempt === attemptRef.current) onProcessGone(); }}
        onRenderProcessGone={() => { if (attempt === attemptRef.current) onProcessGone(); }}
        style={styles.web}
        // Keep a held pan from invoking the iOS text selection loupe.
        textInteractionEnabled={false}
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        // The globe is WebGL.
        androidLayerType="hardware"
        // The kit pads its own chrome with env(safe-area-inset-*).
        contentInsetAdjustmentBehavior="never"
        // The kit's tones are Web Audio; let its context start without a tap.
        mediaPlaybackRequiresUserAction={false}
        {...(Platform.OS === 'ios' ? { allowsInlineMediaPlayback: true } : {})}
      />
      {status === 'loading' && (party || slowLoad) && (
        <View style={[styles.fill, styles.center]} pointerEvents="none">
          <ActivityIndicator size="large" color="#7cc4a0" />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: StyleSheet.absoluteFill,
  web: { flex: 1, backgroundColor: 'transparent' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  failText: { color: colors.white, fontFamily: 'Lexend-Medium', fontSize: 16 },
  retry: { paddingVertical: 10, paddingHorizontal: 22, borderRadius: 12, backgroundColor: colors.primary },
  retryText: { color: colors.white, fontFamily: 'Lexend-SemiBold', fontSize: 16 },
});
