// A flag drawn as cloth: vertical strips of the picture that rise and fall.
// The wave is the quiz round's own: the kit's cloth styles (.mf-cloth,
// mfCloth and its shading, in quiz-kit.css, which _app.js loads on every
// page) on the same markup as the kit's ClothFlag, so the hub, the map page
// and a round wave the same way. It plays once each time `wave` changes to
// a new non-zero value. On top of it the cloth ripples where the mouse (or a
// finger) moves across it. Under reduced motion it is the plain picture.
// Used by the quiz hub's carousel and the map page's banner; it takes only
// the kit's styles, so a page that shows a flag does not load the kit.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import styles from '@/styles/WavingFlag.module.css';

// The mouse's ripple. The cloth bulges a little under the pointer; the bulge
// follows a smoothed pointer and fades in and out, and each strip is a
// spring tied to its neighbours, so the shape is always a soft curve and
// never jumps with the mouse. Times are in seconds: the motion is the same
// at any frame rate.
const LIFT = 8; // px, the bulge's height at the fly end
const FOLLOW = 12; // how fast the bulge catches up with the pointer
const FADE = 5; // how fast it comes and goes
const SPRING = 110; // a strip's pull to its place in the bulge
const DRAG = 15; // what stops it swinging on
const TIE = 260; // how hard neighbours pull each other level

export default function WavingFlag({ src, className = '', alt = '', wave = 0 }) {
  const imgRef = useRef(null);
  const stripsRef = useRef(null);
  const [size, setSize] = useState(null);
  const [still] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  // the cloth: each strip's offset and speed, the smoothed pointer (px after
  // tx) and how much of the bulge shows (on after want)
  const sim = useRef({ y: [], v: [], raf: 0, t: 0, px: 0, tx: 0, on: 0, want: 0 });

  useLayoutEffect(() => {
    const img = imgRef.current;
    if (!img || still) return undefined;
    const measure = () => {
      if (!img.complete || !img.naturalWidth || !img.offsetWidth) return;
      const next = { w: img.offsetWidth, h: img.offsetHeight };
      setSize((p) => (p && p.w === next.w && p.h === next.h ? p : next));
    };
    measure();
    img.addEventListener('load', measure);
    const ro = new ResizeObserver(measure);
    ro.observe(img);
    return () => {
      img.removeEventListener('load', measure);
      ro.disconnect();
    };
  }, [src, still]);

  // Narrow strips, so the mouse's curve is smooth (the kit cuts at most 24).
  const n = size ? Math.max(12, Math.min(40, Math.round(size.w / 11))) : 0;
  const stripW = n ? size.w / n : 0;

  // One frame loop while anything moves. It ends, and clears the strips'
  // offsets, when the pointer is gone and the cloth lies flat again.
  const run = () => {
    const s = sim.current;
    if (s.raf) return;
    s.t = performance.now();
    const tick = (now) => {
      const els = stripsRef.current?.children;
      const count = s.y.length;
      if (!els || !count || !size) { s.raf = 0; return; }
      const dt = Math.min(0.032, Math.max(0.001, (now - s.t) / 1000));
      s.t = now;
      s.px += (s.tx - s.px) * (1 - Math.exp(-dt * FOLLOW));
      s.on += (s.want - s.on) * (1 - Math.exp(-dt * FADE));
      const reach = Math.max(48, size.w * 0.2);
      let moving = s.want > 0 || s.on > 0.01;
      // two half steps: steadier springs on a slow frame
      for (let step = 0; step < 2; step++) {
        const h = dt / 2;
        for (let i = 0; i < count; i++) {
          const dx = (i + 0.5) * (size.w / count) - s.px;
          const goal = -LIFT * s.on * Math.exp(-(dx * dx) / (reach * reach)) * (0.2 + 0.8 * (i / (count - 1)));
          const left = i > 0 ? s.y[i - 1] : s.y[i];
          const right = i < count - 1 ? s.y[i + 1] : s.y[i];
          s.v[i] += (SPRING * (goal - s.y[i]) - DRAG * s.v[i] + TIE * (left + right - 2 * s.y[i])) * h;
        }
        for (let i = 0; i < count; i++) s.y[i] += s.v[i] * h;
      }
      for (let i = 0; i < count; i++) {
        if (Math.abs(s.y[i]) > 0.03 || Math.abs(s.v[i]) > 0.5) moving = true;
        if (els[i]) els[i].style.translate = `0 ${s.y[i].toFixed(2)}px`;
      }
      if (moving) s.raf = requestAnimationFrame(tick);
      else {
        s.raf = 0;
        s.on = 0;
        for (let i = 0; i < count; i++) { s.y[i] = 0; s.v[i] = 0; if (els[i]) els[i].style.translate = ''; }
      }
    };
    s.raf = requestAnimationFrame(tick);
  };

  useEffect(() => {
    const s = sim.current;
    s.y = Array(n).fill(0);
    s.v = Array(n).fill(0);
    return () => {
      cancelAnimationFrame(s.raf);
      s.raf = 0;
      // The offsets a running ripple left on the strips. The strips on screen
      // now are meant, not the ones from when the effect ran.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      for (const el of stripsRef.current?.children || []) el.style.translate = '';
    };
  }, [n]);

  // The cloth is remounted for each new wave (the kit's animation runs on
  // mount). While `wave` is 0 it is still: a flag never asked to wave, or a
  // carousel card that has left the front.
  const lastWave = useRef(0);
  if (wave) lastWave.current = wave;
  // The strip count the current wave was first drawn with. A resize that
  // changes the count mounts new strips, and those alone would wave (the
  // kit's animation runs on mount): after such a change the cloth is still.
  const waveN = useRef({ wave: 0, n: 0 });
  if (n && waveN.current.wave !== lastWave.current) waveN.current = { wave: lastWave.current, n };
  const waving = !!wave && n === waveN.current.n;

  // Where the pointer is over the flag, in the flag's own pixels. offsetX is
  // in the picture's own space, so a carousel card that is turned and drawn
  // smaller needs no maths. (The cloth takes no pointer: the target is the
  // picture.)
  const onMove = (e) => {
    const s = sim.current;
    if (!n || e.target !== imgRef.current) return;
    s.tx = e.nativeEvent.offsetX;
    if (s.want === 0 && s.on < 0.02) s.px = s.tx; // a new touch starts where it lands
    s.want = 1;
    run();
  };
  const onLeave = () => {
    sim.current.want = 0;
    run();
  };

  return (
    <span className={styles.wrap} onPointerMove={n ? onMove : undefined} onPointerLeave={n ? onLeave : undefined}>
      <img ref={imgRef} className={className} src={src} alt={alt} draggable={false} decoding="async" />
      {n > 0 && (
        <span
          key={lastWave.current}
          ref={stripsRef}
          className={`mf-cloth ${styles.cloth}${waving ? '' : ` ${styles.still}`}`}
          aria-hidden="true"
          style={{ '--flag': `url("${src}")` }}
        >
          {Array.from({ length: n }, (_, i) => (
            <span
              key={i}
              className="mf-cloth__strip"
              style={{
                left: Math.floor(i * stripW),
                width: Math.ceil(stripW) + 1,
                // the wave's stagger, counted as on the kit's 24-strip flag, so
                // it lasts as long however many strips there are
                '--i': ((i * 23) / (n - 1)).toFixed(2),
                // the hoist barely moves; the fly end swings most (as the kit)
                '--a': (0.2 + (0.8 * i) / (n - 1)).toFixed(3),
                '--bw': `${size.w}px`,
                '--bh': `${size.h}px`,
                '--bx': `${-Math.floor(i * stripW)}px`,
              }}
            />
          ))}
        </span>
      )}
    </span>
  );
}
