import { beforeEach, describe, expect, it, vi } from 'vitest';

// The module keeps what the SDK was last told, so each test gets a fresh copy.
let betweenPokiRounds, requestPokiHint, reportPokiGameplay;
beforeEach(async () => {
  vi.resetModules();
  ({ betweenPokiRounds, requestPokiHint, reportPokiGameplay } = await import('../components/utils/poki'));
});

function recordingSdk(rewardedBreak = async () => true) {
  const events = [];
  return {
    events,
    gameplayStart: () => events.push('start'),
    gameplayStop: () => events.push('stop'),
    rewardedBreak: async () => {
      events.push('rewarded');
      try {
        return await rewardedBreak();
      } finally {
        events.push('closed');
      }
    },
  };
}

describe('Poki review', () => {
  it('breaks before each subsequent playable round, never before results', () => {
    for (const totalRounds of [1, 5, 10]) {
      for (let round = 1; round <= totalRounds; round++) {
        expect(betweenPokiRounds({ round, totalRounds })).toBe(round < totalRounds);
      }
    }
    expect(betweenPokiRounds({ round: 1, totalRounds: 5, done: true })).toBe(false);
    expect(betweenPokiRounds(null)).toBe(false);
  });

  it('ignores initial idle and repeated equivalent states', () => {
    const sdk = recordingSdk();
    for (const active of [undefined, false, true, true, undefined, false, true, false]) {
      reportPokiGameplay(sdk, active);
    }
    expect(sdk.events).toEqual(['start', 'stop', 'start', 'stop']);
  });

  it.each([true, false, 'error'])('stops gameplay for a hint ad and resumes it after (%s)', async result => {
    const sdk = recordingSdk(async () => {
      if (result === 'error') throw Error('no fill');
      return result;
    });
    reportPokiGameplay(sdk, true);
    await requestPokiHint(sdk, () => {});
    expect(sdk.events).toEqual(['start', 'stop', 'rewarded', 'closed', 'start']);
  });

  it('sends no gameplay events while the hint ad is open', async () => {
    let close;
    const sdk = recordingSdk(() => new Promise(resolve => { close = resolve; }));
    reportPokiGameplay(sdk, true);
    const hint = requestPokiHint(sdk, () => {});
    reportPokiGameplay(sdk, false);
    reportPokiGameplay(sdk, true);
    reportPokiGameplay(sdk, false);
    close(true);
    await hint;
    expect(sdk.events).toEqual(['start', 'stop', 'rewarded', 'closed']);
  });

  it('adds no gameplay events around a hint ad outside gameplay', async () => {
    const sdk = recordingSdk();
    await requestPokiHint(sdk, () => {});
    expect(sdk.events).toEqual(['rewarded', 'closed']);
  });

  it.each([true, false, undefined, 'error'])('only rewards a completed hint ad (%s)', async result => {
    const mute = vi.fn();
    const sdk = { rewardedBreak: async () => {
      expect(mute).toHaveBeenLastCalledWith(true);
      if (result === 'error') throw Error('no fill');
      return result;
    } };
    expect(await requestPokiHint(sdk, mute)).toBe(result === true);
    expect(mute.mock.calls).toEqual([[true], [false]]);
  });
});

describe('Poki build isolation', () => {
  it.each([
    ['true', 'false', true],
    ['true', 'true', false],
    ['false', 'false', false],
  ])('guards Street View links for Poki=%s DuckMath=%s', async (poki, duckmath, blocked) => {
    vi.stubEnv('NEXT_PUBLIC_POKI', poki);
    vi.stubEnv('NEXT_PUBLIC_DUCKMATH', duckmath);
    vi.resetModules();
    try {
      const { streetViewUrl } = await import('../components/utils/openInStreetView');
      expect(streetViewUrl({ lat: 42, lng: -93 }) === null).toBe(blocked);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
