// The ripple travels from the hoist to the free edge, then dies away before
// the next card moves up. Both x and the vertical offset are in flag widths.
const TRAVEL_MS = 660;
const SWING_MS = 1440;
export const FLAG_WAVE_MS = TRAVEL_MS + SWING_MS;

export function flagWave(x, ms) {
  const t = (ms - TRAVEL_MS * x) / SWING_MS;
  if (t <= 0 || t >= 1) return { y: 0, shade: 0 };
  const phase = 3 * Math.PI * t;
  const strength = (0.22 + 0.78 * x) * Math.sin(Math.PI * t) * (1 - t) ** 2 * 3;
  return {
    y: -0.032 * strength * Math.sin(phase),
    shade: 0.05 * strength * (1 - Math.cos(phase)),
  };
}
