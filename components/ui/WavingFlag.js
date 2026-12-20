// The carousel and country map banners wave once on arrival. The image
// keeps its natural layout and receives pointer events throughout the wave.
import { useLayoutEffect, useRef } from 'react';
import { FLAG_WAVE_MS, flagWave } from '../../shared/modes/flagWave';
import styles from '@/styles/WavingFlag.module.css';

const SECTIONS = 40;

export default function WavingFlag({ src, className = '', alt = '', wave = 0 }) {
  const imgRef = useRef(null);
  const canvasRef = useRef(null);

  useLayoutEffect(() => {
    const img = imgRef.current;
    const canvas = canvasRef.current;
    let source, ctx, pad, scale;
    let raf = 0, start = 0, last = 0;
    let pointer = 0, target = 0, lift = 0, hover = 0;

    // Round the corners before bending the flag, so they move with it.
    const prepare = () => {
      scale = window.devicePixelRatio || 1;
      source = document.createElement('canvas');
      source.width = Math.round(img.offsetWidth * scale);
      source.height = Math.round(img.offsetHeight * scale);
      const flat = source.getContext('2d');
      const radius = parseFloat(getComputedStyle(img).borderTopLeftRadius);
      if (!flat || (radius && !flat.roundRect)) return null;
      if (radius) {
        flat.roundRect(0, 0, source.width, source.height, radius * scale);
        flat.clip();
      }
      flat.drawImage(img, 0, 0, source.width, source.height);
      pad = Math.ceil(source.width * 0.04 + 8 * scale);
      // A transparent pixel on either side lets the carousel rotate the
      // canvas without aliasing the vertical edges.
      canvas.width = source.width + 2;
      canvas.height = source.height + 2 * pad;
      canvas.style.left = `-${100 / source.width}%`;
      canvas.style.width = `${100 * canvas.width / source.width}%`;
      canvas.style.top = `-${100 * pad / source.height}%`;
      canvas.style.height = `${100 * canvas.height / source.height}%`;
      return canvas.getContext('2d');
    };

    const tick = (now) => {
      raf = 0;
      if (!img.naturalWidth || !img.offsetWidth || !img.offsetHeight) return;
      if (!start) start = now;
      const elapsed = wave ? now - start : FLAG_WAVE_MS;
      const dt = Math.max(0, now - last) / 1000;
      last = now;
      pointer += (target - pointer) * (1 - Math.exp(-12 * dt));
      lift += (hover - lift) * (1 - Math.exp(-5 * dt));
      if (elapsed >= FLAG_WAVE_MS && !hover && lift < 0.002) {
        canvas.hidden = true;
        canvas.width = 0;
        source = null;
        return;
      }

      if (!source) ctx = prepare();
      // Leave the original image visible when canvas drawing is unavailable.
      if (!ctx) {
        canvas.hidden = true;
        return;
      }
      const { width, height } = source;
      const shade = ctx.createLinearGradient(1, 0, width + 1, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      // Shear between shared endpoints. Each column of pixels is drawn
      // exactly once, including along the moving top and bottom edges.
      let left = 0, top = pad;
      for (let i = 0; i <= SECTIONS; i++) {
        const right = Math.round(width * i / SECTIONS);
        const x = right / width;
        const fold = flagWave(x, elapsed);
        const ripple = lift * 8 * scale * (0.2 + 0.8 * x) * Math.exp(-25 * (x - pointer) ** 2);
        const y = pad + fold.y * width - ripple;
        shade.addColorStop(x, `rgba(0,0,0,${fold.shade})`);
        if (right > left) {
          const w = right - left;
          ctx.setTransform(1, (y - top) / w, 0, 1, left + 1, top);
          ctx.drawImage(source, left, 0, w, height, 0, 0, w, height);
        }
        left = right;
        top = y;
      }
      ctx.resetTransform();
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = 'source-over';
      canvas.hidden = false;
      if (elapsed < FLAG_WAVE_MS || !hover || Math.abs(target - pointer) > 0.001 || lift < 0.998) {
        raf = requestAnimationFrame(tick);
      }
    };

    const run = () => {
      if (raf) return;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    };
    const move = (e) => {
      target = e.offsetX / img.offsetWidth;
      if (!hover && lift < 0.02) pointer = target;
      hover = 1;
      run();
    };
    const leave = () => {
      hover = 0;
      run();
    };
    const resize = new ResizeObserver(() => {
      source = null;
      if (wave || hover) run();
    });
    resize.observe(img);
    if (wave) img.addEventListener('load', run);
    img.addEventListener('pointermove', move);
    img.addEventListener('pointerleave', leave);
    return () => {
      cancelAnimationFrame(raf);
      resize.disconnect();
      img.removeEventListener('load', run);
      img.removeEventListener('pointermove', move);
      img.removeEventListener('pointerleave', leave);
      canvas.hidden = true;
      canvas.width = 0;
    };
  }, [src, wave]);

  return (
    <span className={styles.wrap}>
      <canvas ref={canvasRef} className={styles.cloth} hidden aria-hidden="true" />
      <img ref={imgRef} className={className} src={src} alt={alt} draggable={false} decoding="async" />
    </span>
  );
}
