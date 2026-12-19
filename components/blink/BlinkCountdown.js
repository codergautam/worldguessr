import { useEffect, useState } from 'react';
import { useTranslation } from '@/components/useTranslations';

// Matches .blink-center__prompt--out in styles/blink.css.
const PROMPT_OUT_MS = 260;

// Blink round center text over the blurred pano (styles/blink.css): the 3-2-1
// before the reveal, then "Time's up! Make your guess" until a pin is placed.
// The prompt stays mounted for its fade-out so it never vanishes in one frame.
// mapOpen: the guess map is open. Only the narrow/touch layout acts on it
// (styles/blink.css): there the map's button bar sits where the prompt is.
export default function BlinkCountdown({ blink, hasGuess, mapOpen }) {
  const { t: text } = useTranslation();
  const promptShown = blink?.phase === 'blurred' && !hasGuess;
  const [promptMounted, setPromptMounted] = useState(false);

  useEffect(() => {
    if (promptShown) {
      setPromptMounted(true);
      return;
    }
    const timer = setTimeout(() => setPromptMounted(false), PROMPT_OUT_MS);
    return () => clearTimeout(timer);
  }, [promptShown]);

  return (
    <>
      {blink?.phase === 'countdown' && (
        <div className="blink-center" role="timer" aria-live="assertive">
          <span key={`${blink.run}:${blink.count}`} className="blink-center__digit g2_lexend">{blink.count}</span>
        </div>
      )}
      {(promptShown || promptMounted) && (
        <div className={`blink-center blink-center--prompt ${mapOpen ? 'blink-center--map-open' : ''}`} role="status">
          <span className={`blink-center__prompt g2_lexend ${promptShown ? '' : 'blink-center__prompt--out'}`}>
            {text('blinkGuessNow')}
          </span>
        </div>
      )}
    </>
  );
}
