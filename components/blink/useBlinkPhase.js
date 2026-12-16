import { useEffect, useRef, useState } from 'react';
import { blinkPhaseAt, blinkShortEase, BLINK_COUNTDOWN_MS } from '@/shared/game/blink';

// Blink round phase. Returns null when the round is not a blink round,
// otherwise { phase: 'loading' | 'countdown' | 'reveal' | 'blurred' | 'answer', count, run, shortEase }.
// shortEase: the pano eases in and out of the reveal on the short eases (blinkShortEase).
// The clock starts when `ready` (pano loaded) turns true and stops while
// `paused`, so a host pause or open menu cannot eat the reveal. It also stops
// while the tab is hidden: the clock is wall time, so switching tabs during
// the countdown would otherwise end the reveal unseen (mobile: AppState).
export default function useBlinkPhase({ enabled, revealMs, ready, roundKey, paused, showAnswer }) {
  const [elapsed, setElapsed] = useState(0);
  const [tabVisible, setTabVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  useEffect(() => {
    const onChange = () => setTabVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
  // Bumped each time the clock (re)starts; keys the countdown digit so a
  // resume replays its pop. Without it a "3" that finished animating behind
  // a modal stayed invisible (same key, animation ended at opacity 0).
  const [run, setRun] = useState(0);
  const baseRef = useRef(0);
  const startRef = useRef(null);
  // Changing the timer mid-round (options modal) restarts the round from its
  // 3-2-1 with the new reveal length; a non-blink timer turns blink off.

  useEffect(() => {
    baseRef.current = 0;
    startRef.current = null;
    setElapsed(0);
  }, [roundKey, enabled, revealMs]);

  useEffect(() => {
    if (!enabled || !ready || paused || !tabVisible || showAnswer) return;
    // A pause that lands mid-countdown (a modal, the host) replays the whole
    // 3-2-1 on resume instead of picking up at "2".
    if (baseRef.current < BLINK_COUNTDOWN_MS) baseRef.current = 0;
    startRef.current = Date.now();
    setRun((r) => r + 1);
    let timer = null;
    const tick = () => {
      const e = baseRef.current + Date.now() - startRef.current;
      setElapsed(e);
      const { nextChangeMs } = blinkPhaseAt(e, revealMs);
      if (nextChangeMs != null) timer = setTimeout(tick, nextChangeMs + 5);
    };
    tick();
    return () => {
      clearTimeout(timer);
      if (startRef.current != null) {
        baseRef.current += Date.now() - startRef.current;
        startRef.current = null;
      }
    };
  }, [enabled, ready, paused, tabVisible, showAnswer, revealMs, roundKey]);

  if (!enabled) return null;
  if (showAnswer) return { phase: 'answer', count: 0, run };
  if (!ready) return { phase: 'loading', count: 0, run };
  const { phase, count } = blinkPhaseAt(elapsed, revealMs);
  return { phase, count, run, shortEase: blinkShortEase(phase, revealMs) };
}
