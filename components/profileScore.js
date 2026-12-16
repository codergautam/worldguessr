import { useEffect, useRef, useState } from "react";

// Counts up from 0 when the score first appears, then rolls between values
// (1v1 to 2v2). A hidden copy of the final number holds the width, so nothing
// beside it moves while the digits change. `sizeDigits` sizes the number for at
// least that many characters, so scores shown in turn share one size.
export function ProfileScore({ value, unit, sizeDigits = 0 }) {
    const [shown, setShown] = useState(0);
    const last = useRef(0);

    useEffect(() => {
        if (typeof value !== 'number') return;
        const from = last.current;
        if (from === value) return;
        const duration = from === 0 ? 550 : 350;
        let frame;
        const start = performance.now();
        const tick = (now) => {
            const progress = Math.min(1, (now - start) / duration);
            const next = Math.round(from + (value - from) * (1 - Math.pow(1 - progress, 3)));
            last.current = next;
            setShown(next);
            if (progress < 1) frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [value]);

    const formatted = value?.toLocaleString() ?? '—';
    return (
        <div className="profile-score" style={{ '--digits': Math.max(formatted.length, sizeDigits) }}>
            <span>
                <span>{typeof value === 'number' ? shown.toLocaleString() : '—'}</span>
                <span aria-hidden="true">{formatted}</span>
            </span>
            <small>{unit}</small>
        </div>
    );
}
