/**
 * What the quiz hub remembers on this device, under web's own keys
 * (components/quiz/runStore.js, QuizzesPage.js): the best per mode, the region
 * and the island-nations choice.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { REGIONS } from '@shared/modes/catalog';
import { QUIZ_IDS } from '@shared/modes/client';
import { isBetter } from '@shared/modes/run';

const bestKey = (mode: string) => `wg_quiz_best_${mode}`;
const REGION_KEY = 'wg_quiz_region';
const ISLANDS_KEY = 'wg_quiz_islands';

export type QuizBests = Record<string, number>;

export async function readBests(): Promise<QuizBests> {
  const bests: QuizBests = {};
  try {
    const pairs = await AsyncStorage.multiGet(QUIZ_IDS.map(bestKey));
    QUIZ_IDS.forEach((id, i) => {
      const v = parseInt(pairs[i]?.[1] || '0', 10);
      bests[id] = Number.isFinite(v) ? v : 0;
    });
  } catch {}
  return bests;
}

/** Stores `total` when it beats the mode's record (a race's is a time: lower wins). */
export async function saveBest(mode: string, total: number): Promise<void> {
  try {
    const had = parseInt((await AsyncStorage.getItem(bestKey(mode))) || '0', 10) || 0;
    if (isBetter(mode, total, had)) await AsyncStorage.setItem(bestKey(mode), String(total));
  } catch {}
}

export async function readHubChoices(): Promise<{ region: string; islands: boolean }> {
  try {
    const [[, region], [, islands]] = await AsyncStorage.multiGet([REGION_KEY, ISLANDS_KEY]);
    return { region: region && (REGIONS as readonly string[]).includes(region) ? region : 'all', islands: islands === '1' };
  } catch {
    return { region: 'all', islands: false };
  }
}

export function saveRegion(region: string): void {
  AsyncStorage.setItem(REGION_KEY, region).catch(() => {});
}

export function saveIslands(on: boolean): void {
  AsyncStorage.setItem(ISLANDS_KEY, on ? '1' : '0').catch(() => {});
}
