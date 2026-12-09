/**
 * A quiz run: web's own round screens (@mapfinder/quiz-kit, the MapLibre
 * globe) in a WebView, from the bundle embed/quizEntry.jsx builds
 * (`node embed/build.mjs quiz`). Same bridge as EmbeddedMap: props go in
 * through window.__embedApply, the page posts what a run leaves behind.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { QUIZ_EMBED_HTML } from '../../generated/quizEmbedHtml';
import { INBOUND, OUTBOUND, APPLY_FN } from '@shared/embed/protocol';
import type { QuizRunBody } from '@shared/modes/run';
import { Pressable } from '../ui/SfxPressable';
import { colors, t } from '../../shared';
import { SITE_URL } from '../../constants/config';
import { useSettingsStore } from '../../store/settingsStore';
import type { QuizBests } from '../../services/quizStore';
import { GAME_HUD_MAX_FONT_MULT } from '../../styles/webType';

// The page is ~4 MB of script (MapLibre and its worker); slow phones need a while.
const READY_TIMEOUT_MS = 20000;

interface Props {
  mode: string;
  region: string;
  islands: boolean;
  bests: QuizBests;
  /** board: a race's board ("islands" keeps its own best). */
  onBest: (mode: string, total: number, board?: string) => void;
  onRun: (body: QuizRunBody) => void;
  onRunEnd: () => void;
  /** Play again was pressed: resolve when the run may restart (after an ad). */
  onPlayAgain: () => Promise<void>;
  onExit: () => void;
  /** A page (re)loaded and gets INIT: a new run starts. */
  onReady?: () => void;
}

export default function QuizWebView({ mode, region, islands, bests, onBest, onRun, onRunEnd, onPlayAgain, onExit, onReady }: Props) {
  const webRef = useRef<WebView>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  // A retry remounts the WebView.
  const [attempt, setAttempt] = useState(0);
  const language = useSettingsStore((s) => s.language);
  const sfxVolume = useSettingsStore((s) => s.sfxVolume);
  // The page is full screen under the native X and the system bars. The kit
  // reads env(safe-area-inset-*), which some Android WebViews report as 0.
  const { top, right, bottom, left } = useSafeAreaInsets();

  const send = useCallback((msg: object) => {
    webRef.current?.injectJavaScript(`window.${APPLY_FN} && window.${APPLY_FN}(${JSON.stringify(msg)}); true;`);
  }, []);

  useEffect(() => {
    if (status !== 'loading') return undefined;
    const timer = setTimeout(() => setStatus('failed'), READY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [status, attempt]);

  // The sound level and the language follow the app's settings mid-run, the
  // insets a turn of the device.
  useEffect(() => {
    if (status === 'ready') send({ type: INBOUND.UPDATE_PROPS, props: { lang: language, volume: sfxVolume, insets: { top, right, bottom, left } } });
  }, [status, language, sfxVolume, top, right, bottom, left, send]);

  const revive = useCallback(() => {
    setAttempt((n) => n + 1);
    setStatus('loading');
  }, []);

  const onMessage = useCallback((e: WebViewMessageEvent) => {
    let msg: any;
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    switch (msg?.type) {
      case OUTBOUND.READY:
        setStatus('ready');
        // debug: TEMPORARY, starts the page's frame-rate probe (see DEBUG below).
        send({ type: INBOUND.INIT, props: { mode, region, islands, bests, lang: language, volume: sfxVolume, insets: { top, right, bottom, left }, debug: __DEV__ } });
        onReady?.();
        break;
      case OUTBOUND.QUIZ_BEST:
        if (typeof msg.mode === 'string' && typeof msg.total === 'number') onBest(msg.mode, msg.total, typeof msg.board === 'string' ? msg.board : undefined);
        break;
      case OUTBOUND.QUIZ_RUN:
        if (msg.body && Array.isArray(msg.body.rounds)) onRun(msg.body);
        break;
      case OUTBOUND.QUIZ_RUN_END:
        onRunEnd();
        break;
      case OUTBOUND.QUIZ_PLAY_AGAIN:
        onPlayAgain().catch(() => {}).then(() => send({ type: INBOUND.QUIZ_RESUME }));
        break;
      case OUTBOUND.QUIZ_EXIT:
        onExit();
        break;
      // TEMPORARY (globe frame-rate diagnosis).
      case 'DEBUG':
        console.log('[quiz page]', JSON.stringify(msg));
        break;
    }
  }, [mode, region, islands, bests, language, sfxVolume, top, right, bottom, left, send, onBest, onRun, onRunEnd, onPlayAgain, onExit, onReady]);

  if (status === 'failed') {
    return (
      <View style={styles.center}>
        <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.failText}>{t('error')}</Text>
        <Pressable
          style={styles.retry}
          onPress={() => {
            setAttempt((n) => n + 1);
            setStatus('loading');
          }}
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
        source={{ html: QUIZ_EMBED_HTML, baseUrl: SITE_URL }}
        originWhitelist={['*']}
        onMessage={onMessage}
        onError={() => setStatus('failed')}
        // The OS killed the page's process (WebGL in the background, low
        // memory): load it again; the new page gets INIT and starts a new run.
        onContentProcessDidTerminate={revive}
        onRenderProcessGone={revive}
        style={styles.web}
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
      {status === 'loading' && (
        <View style={[styles.fill, styles.center]} pointerEvents="none">
          <ActivityIndicator size="large" color="#7cc4a0" />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFillObject, backgroundColor: colors.black },
  web: { flex: 1, backgroundColor: colors.black },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.black, gap: 16 },
  failText: { color: colors.white, fontFamily: 'Lexend-Medium', fontSize: 16 },
  retry: { paddingVertical: 10, paddingHorizontal: 22, borderRadius: 12, backgroundColor: colors.primary },
  retryText: { color: colors.white, fontFamily: 'Lexend-SemiBold', fontSize: 16 },
});
