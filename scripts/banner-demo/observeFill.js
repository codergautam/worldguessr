// Local probe only. Start inside googletag.cmd with observeFill(googletag.pubads(), ramp).
// Save JSON.stringify(probe.rows()) for the private dashboard, then call probe.stop().
// No ad or analytics requests. Prices are SDK estimates, including on Google demand.
export function observeFill(pubads, ramp) {
  const totals = new Map();
  const pending = new WeakMap();
  const seen = new WeakSet();
  const current = slot => {
    const unit = ramp.settings?.slots?.[slot.getSlotElementId()];
    return unit?.slot === slot && unit.element?.isConnected ? unit : null;
  };

  function request({ slot }) {
    const unit = current(slot);
    const placement = /^pw-(game|home)-ad-\d+$/.exec(unit?.element.dataset.selectorId)?.[1];
    if (!placement) return;
    // GPT's render size can be null on no-fill. Use the requested WG banner.
    const width = unit.element.closest('.playwire-ad-slot')?.dataset.width;
    const size = { 728: '728x90', 320: '320x50', 300: '300x250' }[width];
    if (!size) return;
    const key = placement + size;
    if (!totals.has(key)) totals.set(key, {
      placement, size, requests: 0, fills: 0, blanks: 0, firstBlankCandidates: 0, bidders: new Map()
    });
    const row = totals.get(key);
    row.requests++;
    pending.set(slot, { row, unit, first: !seen.has(slot) && unit.refreshes === 0 && !unit.imps });
    seen.add(slot);
  }

  // Playwire's winner callback may run before or after our GPT listener.
  function attribute(slot, attempt) {
    if (!attempt.filled || !attempt.winner) return;
    pending.delete(slot);
    const { name, cpm } = attempt.winner;
    const { bidders } = attempt.row;
    if (!bidders.has(name)) bidders.set(name, { name, wins: 0, priced: 0, cpmSum: 0 });
    const bid = bidders.get(name);
    bid.wins++;
    if (Number.isFinite(cpm) && cpm >= 0) { bid.priced++; bid.cpmSum += cpm; }
  }
  const unsubscribe = ramp.onAdRendered?.(({ adUnit, bidder, cpm, currency }) => {
    const slot = ramp.settings?.slots?.[adUnit]?.slot;
    const attempt = pending.get(slot);
    if (!attempt || attempt.winner || current(slot) !== attempt.unit || !bidder || bidder === 'unfilled') return;
    attempt.winner = { name: bidder, cpm: currency === 'USD' ? cpm : null };
    attribute(slot, attempt);
  });

  function render({ slot, isEmpty }) {
    const attempt = pending.get(slot);
    if (!attempt || attempt.filled || current(slot) !== attempt.unit || typeof isEmpty !== 'boolean') return;
    const { row, first } = attempt;
    if (!isEmpty) {
      row.fills++;
      attempt.filled = true;
      attribute(slot, attempt);
      return;
    }
    pending.delete(slot);
    row.blanks++;
    const house = (ramp.activeConfig || ramp.settings.config || ramp.configurations)?.houseAds;
    if (first && row.placement === 'game' && row.size === '728x90' && house && !house[row.size]) {
      row.firstBlankCandidates++;
    }
  }

  pubads.addEventListener('slotRequested', request);
  pubads.addEventListener('slotRenderEnded', render);
  return {
    rows: () => Array.from(totals.values(), row => ({
      ...row, bidders: Array.from(row.bidders.values(), bid => ({ ...bid })), unresolved: row.requests - row.fills - row.blanks
    })),
    stop() {
      unsubscribe?.();
      pubads.removeEventListener('slotRequested', request);
      pubads.removeEventListener('slotRenderEnded', render);
    }
  };
}
