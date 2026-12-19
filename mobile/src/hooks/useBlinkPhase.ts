import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { blinkPhaseAt, blinkShortEase, BLINK_COUNTDOWN_MS } from '@shared/game/blink';

export type BlinkState = {
  phase: 'loading' | 'countdown' | 'reveal' | 'blurred' | 'answer';
  /** The whole second shown in the center during the countdown. */
  count: number;
  /** Clock start count; part of the countdown digit's key. */
  run: number;
  /** The veil eases in and out of the reveal on the short eases (blinkShortEase). */
  shortEase?: boolean;
} | null;

// Mirror of web components/blink/useBlinkPhase.js. Returns null when the round
// is not a blink round. The clock starts when `ready` (pano loaded) turns true
// and stops while `paused`, so a modal cannot eat the reveal. It also stops
// while the app is not in the foreground (a call, the app switcher): the clock
// is wall time, so a trip away would otherwise end the reveal unseen.
export default function useBlinkPhase({ enabled, revealMs, ready, roundKey, paused, showAnswer }: {
  enabled: boolean;
  revealMs: number;
  ready: boolean;
  roundKey: string | number;
  paused: boolean;
  showAnswer: boolean;
}): BlinkState {
  const [elapsed, setElapsed] = useState(0);
  // Bumped each time the clock (re)starts; keys the countdown digit so a
  // resume replays its pop. Without it a "3" that finished animating behind
  // a modal stayed invisible (same key, animation ended at opacity 0).
  const [run, setRun] = useState(0);
  const baseRef = useRef(0);
  const startRef = useRef<number | null>(null);
  // Changing the timer mid-round (options modal) restarts the round from its
  // 3-2-1 with the new reveal length; a non-blink timer turns blink off.
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setAppActive(s === 'active'));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    baseRef.current = 0;
    startRef.current = null;
    setElapsed(0);
  }, [roundKey, enabled, revealMs]);

  useEffect(() => {
    if (!enabled || !ready || paused || !appActive || showAnswer) return;
    // A pause that lands mid-countdown (a modal, the host) replays the whole
    // 3-2-1 on resume instead of picking up at "2".
    if (baseRef.current < BLINK_COUNTDOWN_MS) baseRef.current = 0;
    startRef.current = Date.now();
    setRun((r) => r + 1);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = () => {
      const e = baseRef.current + Date.now() - (startRef.current ?? Date.now());
      setElapsed(e);
      const { nextChangeMs } = blinkPhaseAt(e, revealMs);
      if (nextChangeMs != null) timer = setTimeout(tick, nextChangeMs + 5);
    };
    tick();
    return () => {
      if (timer) clearTimeout(timer);
      if (startRef.current != null) {
        baseRef.current += Date.now() - startRef.current;
        startRef.current = null;
      }
    };
  }, [enabled, ready, paused, appActive, showAnswer, revealMs, roundKey]);

  if (!enabled) return null;
  if (showAnswer) return { phase: 'answer', count: 0, run };
  if (!ready) return { phase: 'loading', count: 0, run };
  const { phase, count } = blinkPhaseAt(elapsed, revealMs);
  return { phase, count, run, shortEase: blinkShortEase(phase, revealMs) };
}
