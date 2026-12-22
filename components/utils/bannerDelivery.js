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
      let timer, observation, step = 'offer';
      const valid = () => active === run && free();
      const visible = () => {
        if (document.hidden || !observation || observation.intersectionRatio < .5) return false;
        if (observation.isVisible !== false) return true;
        // A transparent, empty host can fail paint visibility. Check the slot
        // underneath before offering. Never use this fallback to bill an image.
        if (step !== 'offer' || host.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false) return false;
        const { left, top, width, height } = observation.intersectionRect;
        return width > 0 && height > 0 && [.25, .75].every(x => [.25, .75].every(y =>
          host.parentElement.contains(document.elementFromPoint(left + width * x, top + height * y))));
      };
      const check = () => {
        clearTimeout(timer);
        if (!valid()) return stop();
        if (step && visible()) timer = setTimeout(() => advance().catch(stop), 1000);
      };
      const stop = () => { if (active === run) clear(); };
      const advance = async () => {
        if (!valid()) return stop();
        if (!step || !visible()) return;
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
          // Start a fresh second on the loaded creative, not its empty host.
          observer.disconnect();
          observation = null;
          step = 'view';
          observer.observe(img);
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
          if (step === 'view' && entry.target === host) continue;
          observation = entry;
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
