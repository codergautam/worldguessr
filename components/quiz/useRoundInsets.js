import { useEffect, useState } from 'react';

// The kit's insets for a solo round: the planet is centred in the space
// between the question card's bottom and the top of the map's credit line
// (styles/quiz.css, one 10px line above the safe area), instead of behind
// the card with empty space under it. The insets together never exceed how
// far the screen is taller than wide, so landscape and desktop windows get
// none and the planet keeps its size.
//
// Until the card appears (it only does once play starts) its bottom is worked
// out from the layout: under the safe area and the navbar's band
// (styles/quiz.css), a one-line question with a two-line fact. After that the
// card is measured whenever its height settles (the kit eases it to each
// question's text). Hosts pass `insetsKeepZoom` with these, so a change
// during a run moves the planet without resizing it. `stage` is the element
// around the round.
const CARD = '.mf-card.mf-find, .mf-card.mf-mission';
const BAND = 52;
const CARD_H = 134;
const CREDIT_H = 13;
const SETTLE_MS = 200;

export default function useRoundInsets(stage) {
  const [insets, setInsets] = useState(null);
  useEffect(() => {
    if (!stage) return undefined;
    let card = null;
    let timer = 0;
    const measure = () => {
      const root = getComputedStyle(document.documentElement);
      const safeTop = parseFloat(root.getPropertyValue('--wg-inset-top')) || 0;
      const safeBottom = parseFloat(root.getPropertyValue('--wg-inset-bottom')) || 0;
      const cardBottom = card?.isConnected ? card.offsetTop + card.offsetHeight : safeTop + BAND + CARD_H;
      const room = Math.max(0, stage.clientHeight - stage.clientWidth);
      const top = Math.round(Math.min(cardBottom, room));
      const bottom = Math.round(Math.min(Math.max(4, safeBottom) + CREDIT_H, room - top));
      setInsets((prev) => (prev?.top === top && prev?.bottom === bottom ? prev : { top, right: 0, bottom, left: 0 }));
    };
    const settle = () => {
      clearTimeout(timer);
      timer = setTimeout(measure, SETTLE_MS);
    };
    const sizes = new ResizeObserver(settle);
    const track = () => {
      const next = stage.querySelector(CARD);
      if (!next || next === card) return;
      if (card) sizes.unobserve(card);
      card = next;
      sizes.observe(card);
    };
    const watch = new MutationObserver(track);
    track();
    measure();
    watch.observe(stage, { childList: true, subtree: true });
    window.addEventListener('resize', settle);
    return () => {
      clearTimeout(timer);
      sizes.disconnect();
      watch.disconnect();
      window.removeEventListener('resize', settle);
    };
  }, [stage]);
  return insets;
}
