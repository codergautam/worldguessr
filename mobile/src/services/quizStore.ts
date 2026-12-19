/**
 * What the quiz hub remembers on this device, under web's own keys
 * (components/quiz/runStore.js, QuizzesPage.js): the best per mode (a race
 * also keeps one for its board with the island nations, States one per
 * country, see bestId), the region of each region list and the
 * island-nations choice.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { QUIZ_IDS, isRegionOf, regionStoreKey } from '@shared/modes/client';
import { bestId, bestIds, isBetter } from '@shared/modes/run';

const bestKey = (id: string) => `wg_quiz_best_${id}`;
// Every best the hub can show (bestIds: one per board a mode keeps).
const BEST_IDS: string[] = QUIZ_IDS.flatMap((id: string) => bestIds(id));
// One stored region per list: the continents for the map quizzes together,
// and a key of its own for a mode with its own regions (regionStoreKey).
const REGION_KEYS: string[] = [...new Set<string>(QUIZ_IDS.map((id: string) => regionStoreKey(id)))];
const ISLANDS_KEY = 'wg_quiz_islands';

export type QuizBests = Record<string, number>;

export async function readBests(): Promise<QuizBests> {
  const bests: QuizBests = {};
  try {
    const pairs = await AsyncStorage.multiGet(BEST_IDS.map(bestKey));
    BEST_IDS.forEach((id, i) => {
      const v = parseInt(pairs[i]?.[1] || '0', 10);
      bests[id] = Number.isFinite(v) ? v : 0;
    });
  } catch {}
  return bests;
}

/** Stores `total` when it beats the mode's record (a race's is a time: lower wins). */
export async function saveBest(mode: string, total: number, board?: string): Promise<void> {
  try {
    const key = bestKey(bestId(mode, board));
    const had = parseInt((await AsyncStorage.getItem(key)) || '0', 10) || 0;
    if (isBetter(mode, total, had)) await AsyncStorage.setItem(key, String(total));
  } catch {}
}

/**
 * The stored region of each list (by regionStoreKey), each one checked
 * against its own list; a list with nothing valid stored is left out, so the
 * hub falls back to the mode's default region.
 */
export async function readHubChoices(): Promise<{ regions: Record<string, string>; islands: boolean }> {
  try {
    const pairs = await AsyncStorage.multiGet([...REGION_KEYS, ISLANDS_KEY]);
    const regions: Record<string, string> = {};
    REGION_KEYS.forEach((key, i) => {
      const r = pairs[i]?.[1];
      if (QUIZ_IDS.some((id: string) => regionStoreKey(id) === key && isRegionOf(id, r))) regions[key] = r as string;
    });
    return { regions, islands: pairs[REGION_KEYS.length]?.[1] === '1' };
  } catch {
    return { regions: {}, islands: false };
  }
}

/** Remembers `region` for the list `mode` picks from (its regionStoreKey). */
export function saveRegion(mode: string, region: string): void {
  AsyncStorage.setItem(regionStoreKey(mode), region).catch(() => {});
}

export function saveIslands(on: boolean): void {
  AsyncStorage.setItem(ISLANDS_KEY, on ? '1' : '0').catch(() => {});
}
