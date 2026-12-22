import config from '../../clientConfig';
import { isHostedUrl, otherWideSize } from '../../shared/campaigns';

const demo = process.env.NODE_ENV === 'development' && process.env.NEXT_PUBLIC_CAMPAIGN_DEMO === 'true';

export async function sendDelivery(action, data) {
  const api = demo ? 'http://127.0.0.1:4317' : config().apiUrl;
  const res = await fetch(api + '/api/bannerDelivery', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit',
    referrerPolicy: 'no-referrer', keepalive: action === 'click' || action === 'bidSample', body: JSON.stringify({ action, ...data, supportsHosted: true, supportsScaling: true })
  });
  if (res.ok) return res.json();
}

// Size the link to the image itself, leaving any padding outside the click target.
export function fitBanner(link, img, slotSize, creativeSize = slotSize) {
  const [width, height] = slotSize.split('x').map(Number);
  if (creativeSize === slotSize) return { width, height };
  if (otherWideSize(slotSize) !== creativeSize) return;
  const [w, h] = creativeSize.split('x').map(Number);
  const scale = Math.min(width / w, height / h);
  Object.assign(link.style, { position: 'absolute', inset: '0', margin: 'auto', width: w * scale + 'px', height: h * scale + 'px' });
  Object.assign(img.style, { display: 'block', width: '100%', height: '100%' });
  return { width: w * scale, height: h * scale };
}

// Both deferred auctions and confirmed blanks use the same visible-time clock.
export function bindBackfill(container, host, pubads, ramp, send = sendDelivery, size = '728x90', rotation = {}) {
  const [slotWidth, slotHeight] = size.split('x').map(Number);
  let pending, active, fill;
  let gap = 'gapNeverTracked', previousRender = 'previousUnknown';
  const contentSelector = 'iframe, img, video, canvas, object, embed, a[href]';
  const current = slot => {
    const unit = ramp.settings?.slots?.[slot.getSlotElementId()];
    return unit?.slot === slot && unit.element?.isConnected && container.contains(unit.element) ? unit : null;
  };
  const inGame = () => container.dataset.backfill === 'yes';
  function forgetFill(reason) {
    if (reason) gap = reason;
    fill?.stop?.();
    fill = null;
  }
  // GPT can fire slotOnload on either side of slotRenderEnded. Match both
  // to the same request. A refresh timer also runs in background tabs.
  function loaded({ slot }) {
    if (pending?.slot === slot) pending.loaded = true;
    else if (fill?.slot === slot && !fill.frame) trackFill(fill);
  }
  function trackFill(ad) {
    const { unit, slot } = ad;
    const frame = container.querySelector('iframe');
    if (!frame || !slot.getSlotId || frame.id !== 'google_ads_iframe_' + slot.getSlotId() || !unit.element.contains(frame)) return;
    const source = frame.src;
    ad.frame = frame;
    ad.visibleMs = 0;
    ad.visible = () => {
      if (document.hidden || !frame.isConnected || frame.src !== source || !unit.element.contains(frame)
          || frame.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false) return false;
      const { left, top, width, height } = frame.getBoundingClientRect();
      return width >= slotWidth - 1 && height >= slotHeight - 1 && [.25, .75].every(x => [.25, .75].every(y =>
        document.elementFromPoint(left + width * x, top + height * y) === frame));
    };
    let last;
    const sample = () => {
      const now = performance.now();
      if (!ad.visible()) last = undefined;
      else {
        // Don't credit a suspended tab or a long gap in observations.
        if (last !== undefined && now - last <= 1000) ad.visibleMs += now - last;
        last = now;
      }
      if (ad.visibleMs >= 30000) clearInterval(timer);
    };
    const timer = setInterval(sample, 500);
    // The iframe's own load can arrive after GPT's slotOnload. Start a new
    // clock only for the same confirmed frame, never carry over visible time.
    const reloaded = () => {
      if (fill !== ad) return;
      forgetFill();
      if (pending) gap = 'gapReloadPending';
      else if (active) gap = 'gapReloadBackfill';
      else if (current(slot) !== unit) gap = 'gapSlotChanged';
      else if (unit.isEmpty) gap = 'gapReloadBlank';
      else if (frame.src !== source) gap = 'gapSourceChanged';
      else if (container.querySelector(contentSelector) !== frame) gap = 'gapNodeChanged';
      else {
        fill = { unit, slot };
        trackFill(fill);
      }
    };
    frame.addEventListener('load', reloaded);
    document.addEventListener('visibilitychange', sample);
    ad.stop = () => {
      clearInterval(timer);
      frame.removeEventListener('load', reloaded);
      document.removeEventListener('visibilitychange', sample);
    };
    sample();
  }
  function clear() {
    const old = active;
    active = null;
    old?.stop?.();
  }
  // A deferred auction precedes slotRequested. Only retire the exact paid
  // frame we observed, and only when the new image is ready to take its place.
  rotation.remaining = (unit, report) => {
    const blocked = reason => {
      report?.(reason);
      return Infinity;
    };
    if (pending) return blocked('pending');
    if (current(unit.slot) !== unit) return blocked('slotChanged');
    const content = container.querySelector(contentSelector);
    if (!content && fill?.unit !== unit) return 0;
    if (fill?.unit !== unit) {
      // Keep the original decision count. Only report fixed labels about
      // the last render, why we lost track of it and what remains now.
      if (report) {
        let kind = 'frameOther', response = 'responseUnknown', box = 'boxUnknown';
        try {
          if (content.tagName !== 'IFRAME') kind = 'frameNonIframe';
          else if (content.id === 'google_ads_iframe_' + unit.slot.getSlotId()) kind = 'frameGpt';
          else if (content.id?.startsWith('google_ads_iframe_')) kind = 'frameOtherGpt';
          else if (content.id?.startsWith('pw_ads_iframe_')) kind = 'framePlaywire';
        } catch {}
        try {
          if (unit.slot.getResponseInformation) response = unit.slot.getResponseInformation() ? 'responsePresent' : 'responseEmpty';
          const rect = content.getBoundingClientRect?.();
          if (rect) box = !rect.width || !rect.height ? 'boxZero'
            : rect.width < slotWidth - 1 || rect.height < slotHeight - 1 ? 'boxSmall' : 'boxFull';
        } catch {}
        report('unknownFrame', fill ? 'gapOtherUnit' : gap, kind, previousRender, response, box);
      }
      return Infinity;
    }
    if (!fill.frame) return blocked('frameMissing');
    if (content !== fill.frame) return blocked('otherContent');
    if (!pubads.clear) return blocked('clearMissing');
    if (container.querySelectorAll(contentSelector).length !== 1) return blocked('otherContent');
    if (!fill.visible()) return blocked('frameHidden');
    return Math.max(0, 30000 - fill.visibleMs);
  };
  rotation.take = unit => {
    if (rotation.remaining(unit) !== 0) return false;
    clear();
    if (fill?.unit !== unit) return true;
    forgetFill('gapDirectClear');
    return pubads.clear([unit.slot]) && !container.querySelector(contentSelector);
  };
  function requested({ slot }) {
    if (active?.slot === slot) clear();
    const unit = current(slot);
    if (!unit) return;
    clear();
    pending = { slot, unit, refreshes: unit.refreshes, imps: unit.imps };
  }
  function rendered({ slot, isEmpty, slotContentChanged }) {
    if (pending?.slot === slot || fill?.slot === slot) {
      previousRender = isEmpty === true ? 'previousBlank' : isEmpty === false ? 'previousPaid' : 'previousUnknown';
    }
    if (isEmpty !== true) {
      if (active?.slot === slot) clear();
      if (fill?.slot === slot) forgetFill(pending?.slot === slot ? 'gapUnknownRender' : 'gapExtraRender');
    }
    // Consume each Playwire request once, including refreshes on the same slot.
    if (pending?.slot !== slot) return;
    const { unit, refreshes, imps, loaded } = pending;
    pending = null;
    if (current(slot) !== unit) {
      gap = 'gapSlotChanged';
      return;
    }
    if (isEmpty === false) {
      forgetFill();
      fill = { slot, unit };
      if (loaded) trackFill(fill);
      return;
    }
    if (isEmpty !== true) return;
    if (slotContentChanged !== false || loaded) forgetFill(loaded ? 'gapBlankLoaded'
      : slotContentChanged === true ? 'gapBlankChanged' : 'gapBlankUnspecified');
    if (rotation.trackOnly) return;
    const previous = fill?.unit === unit && fill.frame && typeof pubads.clear === 'function' ? fill : null;
    const inGameAtRender = inGame();
    // RAMP increments refreshes when bidding starts. A counted banner can
    // stay clickable until slotRequested, but never start a new ad mid-bid.
    let counted = false;
    const blocked = () => {
      if (!inGameAtRender || !inGame()) return 'outsideGame';
      if (!container.isConnected || current(slot) !== unit || unit.imps !== imps
          || (!counted && unit.refreshes !== refreshes)) return 'auction';
      if (unit.isEmpty !== true) return 'notEmpty';
      if (unit.rules?.refresh?.blankAdSetting !== 'next') return 'refreshRule';
      if (ramp.settings.roadblockActive) return 'roadblock';
      const house = (ramp.activeConfig || ramp.settings.config || ramp.configurations)?.houseAds;
      if (!house || Array.isArray(house)) return 'unknownHouse';
      if (house[size]) return 'house';
      const content = container.querySelector(contentSelector);
      if (previous && fill === previous && content === previous.frame && container.querySelectorAll(contentSelector).length === 1
          && unit.element.contains(content)) return;
      if (content) return content.tagName === 'IFRAME' ? 'iframe' : 'creative';
    };
    // Allow the SDK's own render listener to finish, including house ads.
    const run = { slot };
    active = run;
    Promise.resolve().then(async () => {
      if (active !== run) return;
      // The refresh clock starts before the old creative finishes loading.
      // Give it time to finish its 30s without ever delaying Playwire.
      const retained = () => previous && container.querySelector(contentSelector) === previous.frame;
      if (!blocked() && retained() && previous.visibleMs < 30000) {
        await new Promise(resolve => {
          const deadline = performance.now() + 20000;
          const wait = setInterval(() => {
            if (blocked() || !retained() || previous.visibleMs >= 30000 || performance.now() >= deadline) run.stop();
          }, 250);
          run.stop = () => { clearInterval(wait); resolve(); };
        });
      }
      const reason = active !== run ? 'auction' : blocked() || (retained() && previous.visibleMs < 30000 ? 'iframe' : null);
      const reply = await send('blank', { candidate: !reason, reason: reason || 'eligible', retained: !reason && !!retained(),
        ...(size !== '728x90' && { size }) });
      if (reason || active !== run || !reply?.token || blocked()) return;
      const token = reply.token;
      let timer, observation, since, step = 'offer';
      const valid = () => active === run && !blocked();
      const visible = () => {
        if (retained()) return previous.visible();
        if (observation.isVisible !== false) return true;
        // Chromium counts the transparent navbar over the slot as covering it.
        // Hit testing skips it but still finds dialogs and other real covers.
        if (host.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false) return false;
        const { left, top, width, height } = host.getBoundingClientRect();
        return [.25, .75].every(x => [.25, .75].every(y =>
          host.parentElement.contains(document.elementFromPoint(left + width * x, top + height * y))));
      };
      // Nothing reports a cover opening or closing under the navbar, so sample
      // until the slot has stayed clear for a full second.
      const check = () => {
        clearTimeout(timer);
        if (!valid()) return stop();
        if (!step || document.hidden || !(observation?.intersectionRatio >= .5)) {
          since = null;
          return;
        }
        if (!visible()) since = null;
        else since ??= Date.now();
        if (since !== null && Date.now() - since >= 1000) advance().catch(stop);
        else timer = setTimeout(check, 250);
      };
      const stop = () => { if (active === run) clear(); };
      const advance = async () => {
        const action = step;
        step = null;
        since = null;
        const data = await send(action, { token });
        if (!valid() || !data) return stop();
        if (action === 'view') {
          if (!data.ok) return stop();
          counted = true;
          link.href = destination;
          link.style.pointerEvents = 'auto';
          const click = () => { if (valid()) send('click', { token }).catch(() => {}); };
          link.onclick = click;
          // A middle click opens the link without a click event.
          link.onauxclick = event => { if (event.button === 1) click(); };
          return;
        }
        if (!data.image || !data.destination) return stop();
        destination = data.destination;
        const img = document.createElement('img');
        const hosted = isHostedUrl(data.image);
        if (hosted) link.target = '_top';
        img.referrerPolicy = 'no-referrer';
        img.alt = 'Advertisement · ' + data.client;
        img.width = slotWidth;
        img.height = slotHeight;
        // Inline images leave a clickable gap below them.
        img.style.display = 'block';
        img.onerror = stop;
        img.onload = () => {
          if (!valid() || ((hosted || data.creativeSize) && img.naturalWidth + 'x' + img.naturalHeight !== (data.creativeSize || size))) return stop();
          if (!fitBanner(link, img, size, data.creativeSize)) return stop();
          if (retained()) {
            if (!previous.visible() || previous.visibleMs < 30000) return stop();
            forgetFill('gapBackfillClear');
            try {
              if (!pubads.clear([slot]) || !valid()) return stop();
            } catch { return stop(); }
          }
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
        if (hosted) img.decode?.().catch(stop);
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
  pubads.addEventListener('slotOnload', loaded);
  pubads.addEventListener('slotRenderEnded', rendered);
  return () => {
    pending = null;
    clear();
    forgetFill();
    pubads.removeEventListener('slotRequested', requested);
    pubads.removeEventListener('slotOnload', loaded);
    pubads.removeEventListener('slotRenderEnded', rendered);
  };
}
