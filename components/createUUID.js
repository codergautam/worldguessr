export function createCode() {
    return Math.floor(100000 + Math.random() * 900000);
}

// Account secrets (session tokens) and rejoin codes come from here, so this
// must be a CSPRNG: Math.random can be predicted from its earlier outputs.
export function createUUID() {
    const c = globalThis.crypto;
    if (typeof c.randomUUID === 'function') return c.randomUUID();
    // Browsers without randomUUID (non-secure contexts) still have getRandomValues.
    const b = c.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
}
