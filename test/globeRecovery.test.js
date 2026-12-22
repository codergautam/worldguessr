import { expect, test, vi } from 'vitest';
import { programFor as fills } from '../lib/globe/render/fills.js';
import { programFor as lines } from '../lib/globe/render/lines.js';
import { programFor as circles } from '../lib/globe/render/circles.js';
import { programFor as extrusions } from '../lib/globe/render/extrusions.js';

vi.mock('../lib/globe/render/gl.js', () => ({
  program: () => ({}),
  uniforms: () => ({}),
}));

test('a restored WebGL context needs fresh programs and uniform locations', () => {
  const invalid = new Set();
  const gl = { isProgram: program => !invalid.has(program) };
  for (const programFor of [fills, lines, circles, extrusions]) {
    const first = programFor(gl);
    expect(programFor(gl)).toBe(first);
    invalid.add(first.prog);
    const restored = programFor(gl);
    expect(restored.prog).not.toBe(first.prog);
    expect(restored.U).not.toBe(first.U);
    expect(programFor(gl)).toBe(restored);
  }
});
