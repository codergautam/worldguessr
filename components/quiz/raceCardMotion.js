// The kit replaces the target and fact inside the same card. Measure the
// natural lines, not the animated card, so a wrap moves the Hint with it.
export function raceCardMotion(stage) {
  if (!stage || !window.ResizeObserver || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let heading;
  let fact;
  let previous;
  let resize;
  const lines = new ResizeObserver(() => {
    if (!heading?.isConnected) return;
    const next = heading.offsetHeight + (fact?.offsetHeight || 0);
    const delta = next - previous;
    previous = next;
    if (!delta) return;
    const card = heading.parentElement;
    const from = resize?.playState === 'running' ? card.offsetHeight : card.offsetHeight - delta;
    resize?.cancel();
    resize = card.animate([{ height: from + 'px' }, { height: card.offsetHeight + 'px' }], {
      duration: 230, easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    });
  });
  const attach = () => {
    if (heading && stage.contains(heading)) return;
    lines.disconnect();
    heading = stage.querySelector('.mf-quiz--race .mf-find__heading');
    if (!heading) return;
    fact = heading.parentElement.querySelector('.mf-find__fact');
    previous = heading.offsetHeight + (fact?.offsetHeight || 0);
    lines.observe(heading);
    if (fact) lines.observe(fact);
  };
  const changes = new MutationObserver(attach);
  changes.observe(stage, { childList: true, subtree: true });
  attach();
  return () => {
    changes.disconnect();
    lines.disconnect();
    resize?.cancel();
  };
}
