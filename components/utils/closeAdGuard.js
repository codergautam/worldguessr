const slots = '.home_ad, #adBanner, .playwire-ad-slot, [id^="pw-home-ad-"], [id^="pw-game-ad-"]';

export function installCloseAdGuard() {
  function scan() {
    if (document.hidden) return;
    for (const label of document.body.querySelectorAll(':not(script, style, noscript, :empty)')) {
      if (!label.isConnected || label.children.length || !/^[×x✕ ]*close\s+ad$/i.test(label.textContent.trim())) continue;
      // The .ttx-lb wrapper can be below the viewport with its child translated back up.
      const b = label.getBoundingClientRect();
      if (!b.width || !b.height || b.bottom <= 0 || b.top >= innerHeight || b.right <= 0 || b.left >= innerWidth) continue;

      // A banner can inject its own floating child. Never remove the slot or a wrapper around it.
      for (let el = label; el && el !== document.body; el = el.parentElement) {
        if (!['fixed', 'sticky'].includes(getComputedStyle(el).position)) continue;
        if (!(el instanceof HTMLElement) || el.matches(slots) || el.querySelector(slots)) break;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && r.height < innerHeight * 0.5) {
          // Detach the iframe with its overlay. Destroying the RAMP unit would also kill the banner.
          el.remove();
        }
        break;
      }
    }
  }

  scan();
  const timer = setInterval(scan, 2000);
  return () => clearInterval(timer);
}
