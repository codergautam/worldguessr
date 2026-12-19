const slots = '.home_ad, #adBanner, .playwire-ad-slot';

export function installCloseAdGuard() {
  const saved = new Map();

  function restore(el, [display, priority]) {
    if (display) el.style.setProperty('display', display, priority);
    else el.style.removeProperty('display');
  }

  function scan() {
    for (const [el, original] of saved) {
      if (!el.isConnected || el.matches(slots) || el.querySelector(slots)) {
        restore(el, original);
        saved.delete(el);
      } else {
        el.style.setProperty('display', 'none', 'important');
      }
    }

    for (const label of document.body.querySelectorAll('*')) {
      if (label.children.length || !/^[×x✕ ]*close\s+ad$/i.test(label.textContent.trim())) continue;
      const b = label.getBoundingClientRect();
      if (!b.width || !b.height || b.bottom <= 0 || b.top >= innerHeight || b.right <= 0 || b.left >= innerWidth) continue;

      // A banner can inject its own floating child. Never hide the slot or a wrapper around it.
      for (let el = label; el && el !== document.body; el = el.parentElement) {
        if (!['fixed', 'sticky'].includes(getComputedStyle(el).position)) continue;
        if (!(el instanceof HTMLElement) || saved.has(el) || el.matches(slots) || el.querySelector(slots)) break;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && r.height < innerHeight * 0.5) {
          saved.set(el, [el.style.getPropertyValue('display'), el.style.getPropertyPriority('display')]);
          el.style.setProperty('display', 'none', 'important');
        }
        break;
      }
    }
  }

  scan();
  const timer = setInterval(scan, 2000);
  return () => {
    clearInterval(timer);
    for (const [el, original] of saved) restore(el, original);
    saved.clear();
  };
}
