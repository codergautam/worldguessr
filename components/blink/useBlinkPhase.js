import { useEffect, useRef, useState } from 'react';
import { blinkPhaseAt, BLINK_COUNTDOWN_MS } from '@/shared/game/blink';

// Blink round phase. Returns null when the round is not a blink round,
// otherwise { phase: 'loading' | 'countdown' | 'reveal' | 'blurred' | 'answer', count }.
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
  const baseRef = useRef(0);
  const startRef = useRef(null);
  // The reveal length is the timer as it stood when the reveal began. Changing
  // the timer later in the round (options mid-round) must not re-reveal the
  // pano; a change during loading or the countdown still applies.
  const revealRef = useRef(revealMs);
  if (elapsed < BLINK_COUNTDOWN_MS) revealRef.current = revealMs;

  useEffect(() => {
    baseRef.current = 0;
    startRef.current = null;
    setElapsed(0);
  }, [roundKey, enabled]);

  useEffect(() => {
    if (!enabled || !ready || paused || !tabVisible || showAnswer) return;
    startRef.current = Date.now();
    let timer = null;
    const tick = () => {
      const e = baseRef.current + Date.now() - startRef.current;
      setElapsed(e);
      const { nextChangeMs } = blinkPhaseAt(e, revealRef.current);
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
  if (showAnswer) return { phase: 'answer', count: 0 };
  if (!ready) return { phase: 'loading', count: 0 };
  const { phase, count } = blinkPhaseAt(elapsed, revealRef.current);
  return { phase, count };
}
