import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cachedProgression,
  clearProgressionCache,
  loadProgression,
  markStatsPending,
  markStatsSaved,
} from '../components/utils/progressionCache.js';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

let calls;
let latestXp;

beforeEach(() => {
  vi.useRealTimers();
  calls = 0;
  latestXp = 100;
  globalThis.window = { cConfig: { apiUrl: 'http://api.test' } };
  globalThis.fetch = vi.fn(async () => {
    calls += 1;
    const xp = latestXp;
    return { ok: true, json: async () => ({ progression: [{ totalXp: xp }] }) };
  });
  markStatsSaved();
  clearProgressionCache();
});

afterEach(() => {
  markStatsSaved();
  clearProgressionCache();
  vi.useRealTimers();
});

const lastXp = data => data.progression.at(-1).totalXp;

describe('profile graph cache', () => {
  it('shares one request between the tabs of an open profile', async () => {
    const first = await loadProgression('private_a', { userId: 'a' });
    const second = await loadProgression('private_a', { userId: 'a' });
    expect(calls).toBe(1);
    expect(second).toBe(first);
    expect(lastXp(cachedProgression('private_a'))).toBe(100);
  });

  it('fetches again after the profile closes', async () => {
    await loadProgression('private_a', { userId: 'a' });
    clearProgressionCache();
    latestXp = 200;
    expect(lastXp(await loadProgression('private_a', { userId: 'a' }))).toBe(200);
    expect(calls).toBe(2);
  });
});

describe('waiting for a multiplayer save', () => {
  it('holds the request until statsSaved, then shows the saved game', async () => {
    markStatsPending();
    const request = loadProgression('private_a', { userId: 'a' });
    await flush();
    expect(calls).toBe(0);

    latestXp = 300; // the save lands, then the server says so
    markStatsSaved();
    expect(lastXp(await request)).toBe(300);
    expect(calls).toBe(1);

    // The request that waited is fresh, so a tab switch reuses it.
    await loadProgression('private_a', { userId: 'a' });
    expect(calls).toBe(1);
  });

  it('drops data fetched before the save so the next load includes the game', async () => {
    await loadProgression('private_a', { userId: 'a' });
    markStatsPending();
    latestXp = 400;
    markStatsSaved();
    expect(cachedProgression('private_a')).toBe(null);
    expect(lastXp(await loadProgression('private_a', { userId: 'a' }))).toBe(400);
    expect(calls).toBe(2);
  });

  it('a save slower than the timeout still reaches the next load', async () => {
    vi.useFakeTimers();
    markStatsPending();
    const request = loadProgression('private_a', { userId: 'a' });
    await vi.advanceTimersByTimeAsync(10000);
    expect(lastXp(await request)).toBe(100);
    expect(calls).toBe(1);

    latestXp = 500; // statsSaved arrives after the client stopped waiting
    markStatsSaved();
    expect(lastXp(await loadProgression('private_a', { userId: 'a' }))).toBe(500);
    expect(calls).toBe(2);
  });

  it('a lost statsSaved message only delays the graph, never blocks it', async () => {
    vi.useFakeTimers();
    markStatsPending();
    const request = loadProgression('private_a', { userId: 'a' });
    await vi.advanceTimersByTimeAsync(9999);
    expect(calls).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await request;
    expect(calls).toBe(1);

    // Nothing is pending any more: the next profile loads at once.
    clearProgressionCache();
    await loadProgression('private_a', { userId: 'a' });
    expect(calls).toBe(2);
  });
});
