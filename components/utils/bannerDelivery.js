import config from '../../clientConfig';

const demo = process.env.NODE_ENV === 'development' && process.env.NEXT_PUBLIC_CAMPAIGN_DEMO === 'true';

export async function sendDelivery(action, data) {
  const api = demo ? 'http://127.0.0.1:4317' : config().apiUrl;
  const res = await fetch(api + '/api/bannerDelivery', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit',
    referrerPolicy: 'no-referrer', keepalive: action === 'click', body: JSON.stringify({ action, ...data })
  });
  if (res.ok) return res.json();
}

// Observe one declaration. Only the separate WG host is writable. RAMP keeps
// ownership of its element, auction schedule and visibility for the whole game.
export function bindBackfill(container, host, pubads, ramp, send = sendDelivery) {
  let pending, active, seen = false;
  const current = slot => {
    const unit = ramp.settings?.slots?.[slot.getSlotElementId()];
    return unit?.slot === slot && unit.element?.isConnected && container.contains(unit.element) ? unit : null;
  };
  function clear() {
    const old = active;
    active = null;
    old?.stop?.();
  }
  function requested({ slot }) {
    if (active?.slot === slot) clear();
    const unit = current(slot);
    if (!unit) return;
    clear();
    pending = { slot, unit, first: !seen && unit.refreshes === 0 && unit.imps === 0 };
    seen = true;
  }
  function rendered({ slot, isEmpty }) {
    if (active?.slot === slot) clear();
    if (pending?.slot !== slot) return;
    const { unit, first } = pending;
    pending = null;
    if (isEmpty !== true || current(slot) !== unit) return;
    // RAMP increments refreshes when bidding starts. A counted banner can
    // stay clickable until slotRequested, but never start a new ad mid-bid.
    let counted = false;
    const free = () => {
      const house = (ramp.activeConfig || ramp.settings.config || ramp.configurations)?.houseAds;
      return first && container.isConnected && container.dataset.backfill === 'yes'
        && current(slot) === unit && unit.imps === 0 && (counted || unit.refreshes === 0) && unit.isEmpty === true
        && unit.rules?.refresh?.blankAdSetting === 'next' && !ramp.settings.roadblockActive
        && house && !Array.isArray(house) && !house['728x90']
        && !container.querySelector('iframe, img, video, canvas, object, embed, a[href]');
    };
    // Allow the SDK's own render listener to finish, including house ads.
    const run = { slot };
    active = run;
    Promise.resolve().then(async () => {
      if (active !== run) return;
      const candidate = !!free();
      const reply = await send('blank', { candidate });
      if (!candidate || active !== run || !reply?.token || !free()) return;
      const token = reply.token;
      let timer, visible = false, step = 'offer';
      const valid = () => active === run && free();
      const check = () => {
        clearTimeout(timer);
        if (!valid()) return stop();
        if (visible && !document.hidden && step) timer = setTimeout(() => advance().catch(stop), 1000);
      };
      const stop = () => { if (active === run) clear(); };
      const advance = async () => {
        if (!valid()) return stop();
        if (!visible || document.hidden || !step) return;
        const action = step;
        step = null;
        const data = await send(action, { token });
        if (!valid() || !data) return stop();
        if (action === 'view') {
          if (!data.ok) return stop();
          counted = true;
          link.href = destination;
          link.style.pointerEvents = 'auto';
          link.onclick = () => { if (valid()) send('click', { token }).catch(() => {}); };
          return;
        }
        if (!data.image || !data.destination) return stop();
        destination = data.destination;
        const img = document.createElement('img');
        img.alt = 'Advertisement · ' + data.client;
        img.width = 728;
        img.height = 90;
        img.onerror = stop;
        img.onload = () => {
          if (!valid()) return stop();
          host.append(link);
          // A hidden or blocked slot may never request again. Bound the
          // display time independently of the wait for the image to load.
          clearTimeout(expiry);
          expiry = setTimeout(stop, 30000);
          step = 'view';
          check();
        };
        link.append(img);
        img.src = data.image;
      };
      let destination;
      const link = document.createElement('a');
      link.target = '_blank';
      link.rel = 'sponsored noopener noreferrer';
      link.style.display = 'block';
      link.style.pointerEvents = 'none';
      const mutations = new MutationObserver(() => { if (!valid()) stop(); });
      const observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          visible = entry.intersectionRatio >= .5 && entry.isVisible !== false;
          check();
        }
      }, { threshold: .5, trackVisibility: true, delay: 100 });
      let expiry = setTimeout(stop, 25000); // Unconfirmed ticket lifetime.
      run.stop = () => {
        clearTimeout(timer);
        clearTimeout(expiry);
        observer.disconnect();
        mutations.disconnect();
        document.removeEventListener('visibilitychange', check);
        window.removeEventListener('pagehide', stop);
        host.replaceChildren();
      };
      mutations.observe(container, { childList: true, subtree: true, attributes: true });
      document.addEventListener('visibilitychange', check);
      window.addEventListener('pagehide', stop);
      observer.observe(host);
    }).catch(() => { if (active === run) clear(); });
  }
  pubads.addEventListener('slotRequested', requested);
  pubads.addEventListener('slotRenderEnded', rendered);
  return () => {
    pending = null;
    clear();
    pubads.removeEventListener('slotRequested', requested);
    pubads.removeEventListener('slotRenderEnded', rendered);
  };
}
