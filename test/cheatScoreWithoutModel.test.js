import { describe, expect, it, vi } from 'vitest';

// Its own file: the model is read once, when cheatScore.js is first imported.
vi.mock('fs', async (original) => {
  const fs = await original();
  const readFileSync = (path, ...rest) => {
    if (String(path).includes('cheatModel.json')) throw Object.assign(new Error('gone'), { code: 'ENOENT' });
    return fs.readFileSync(path, ...rest);
  };
  return { ...fs, readFileSync, default: { ...fs, readFileSync } };
});
vi.spyOn(console, 'warn').mockImplementation(() => {});

const { hasModel } = await import('../serverUtils/cheatScore.js');
const { evidenceForReport, loadEvidence } = await import('../serverUtils/reportEvidence.js');
const ME = '507f1f77bcf86cd799439011';

describe('without the model file', () => {
  it('has no score at all, so nothing is saved or shown', async () => {
    expect(hasModel).toBe(false);
    expect(await loadEvidence(ME)).toBeNull();
    expect(await evidenceForReport('cheating', ME)).toBeUndefined();
  });
});
