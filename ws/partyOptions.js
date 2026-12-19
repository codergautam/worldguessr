import { readFileSync } from 'node:fs';
import { getMode } from '../shared/modes/catalog.js';
import { isRegionOf } from '../shared/modes/client.js';
import { buildRaceOrder, partyCountryRounds, resolveQuizOptions } from '../shared/modes/party.js';
import { boardRounds, generateRounds } from '../shared/modes/rounds.js';

export const PARTY_QUIZ_VERSION = 2;
export const QUIZ_GATE_SENTENCE = 'Play the new modes on worldguessr.com for now';

const stateBoards = new Map();

function stateBoard(mode, region) {
  if (stateBoards.has(region)) return stateBoards.get(region);
  if (!isRegionOf(mode, region)) throw new Error('Invalid state board');
  const url = new URL(`../public/modes/states/${region.toLowerCase()}.json`, import.meta.url);
  const items = new Map();
  for (const { properties } of JSON.parse(readFileSync(url, 'utf8')).features) {
    const { code, lat, long, rank } = properties;
    if (code && Number.isFinite(lat) && Number.isFinite(long) && !items.has(code)) {
      items.set(code, { code, lat, long, rank });
    }
  }
  if (items.size !== getMode(mode).boardSizes[region]) throw new Error('Incomplete state board');
  const board = [...items.values()];
  stateBoards.set(region, board);
  return board;
}

export function generatePartyRaceOrder({ mode, region, islands, raceCount }) {
  const board = getMode(mode).pool === 'board'
    ? boardRounds(stateBoard(mode, region), { mode })
    : partyCountryRounds({ mode, region, islands });
  return buildRaceOrder(board, raceCount);
}

// Every target of a whole race board, as a solo race finds them.
export function raceBoardCodes({ mode, region, islands }) {
  return getMode(mode).pool === 'board'
    ? stateBoard(mode, region).map(item => item.code)
    : partyCountryRounds({ mode, region, islands }).map(round => round.country);
}

export function prepareQuizOptions(saved, patch) {
  try {
    const result = resolveQuizOptions(saved, patch);
    if (result.error) return result;
    const active = result.active;
    if (active.raceCount) {
      const order = generatePartyRaceOrder(active);
      return { ...result, order, locations: [] };
    }
    const locations = generateRounds({ mode: active.mode, count: active.rounds, region: active.region });
    if (locations.length !== active.rounds) return { error: 'emptyBoard' };
    return { ...result, order: null, locations };
  } catch (error) {
    console.error('Error preparing quiz party', error);
    return { error: 'emptyBoard' };
  }
}

export function classicPreference(game) {
  return {
    location: game.location ?? 'all',
    displayLocation: game.displayLocation ?? 'World',
    rounds: game.rounds,
    timePerRound: game.timePerRound,
    nm: !!game.nm,
    npz: !!game.npz,
    showRoadName: game.showRoadName ?? true,
  };
}

export function prepareClassicOptions(current, patch) {
  const { timePerRound, ...values } = current;
  const next = { ...values, timePerRound: timePerRound / 1000 };
  for (const key of Object.keys(next)) {
    if (patch[key] !== undefined) next[key] = patch[key];
  }
  if (typeof next.location !== 'string' || !next.location ||
      !Number.isInteger(next.rounds) || next.rounds < 1 || next.rounds > 20 ||
      !Number.isInteger(next.timePerRound) || next.timePerRound < 10 ||
      (next.timePerRound > 300 && next.timePerRound !== 86_400)) return null;

  return {
    ...next,
    displayLocation: typeof next.displayLocation === 'string' ? next.displayLocation.slice(0, 30) : null,
    timePerRound: next.timePerRound * 1000,
    nm: !!next.nm,
    npz: !!next.npz,
    showRoadName: !!next.showRoadName,
  };
}

export function preparePartyComms(game, patch, guestHost) {
  const { disableChat, disableEmotes } = patch;
  if ((disableChat !== undefined && typeof disableChat !== 'boolean') ||
      (disableEmotes !== undefined && typeof disableEmotes !== 'boolean')) return null;
  if (guestHost) return { disableChat: true, disableEmotes: disableEmotes ?? game.disableEmotes };
  if (disableChat === undefined && disableEmotes === undefined) {
    return { disableChat: game.disableChat, disableEmotes: game.disableEmotes };
  }

  const chatDisabled = disableChat ?? !disableEmotes;
  return { disableChat: chatDisabled, disableEmotes: !chatDisabled || (disableEmotes ?? false) };
}
