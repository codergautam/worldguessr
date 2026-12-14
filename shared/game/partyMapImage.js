import { getMode } from '../modes/catalog.js';

export const PARTY_STREET_IMAGE = '/street1.jpg';

export function partyQuizImage(quizId, region) {
  if (quizId === 'states' && region !== 'US' && getMode(quizId).regions.includes(region)) {
    return `states-${region.toLowerCase()}.png`;
  }
  return `${quizId}.png`;
}

export function partyMapImage(map, quizId, region) {
  if (quizId) return `/modes/party/${partyQuizImage(quizId, region)}`;
  return map === 'all' ? '/world-tile.jpg' : PARTY_STREET_IMAGE;
}

export function partyMapHint(map) {
  if (!map || map === 'all') return 'partyWorldHint';
  return partyMapCountry(map) ? 'partyCountryHint' : 'partyCommunityHint';
}

// Community slugs can also be two characters. Only official maps send uppercase codes.
export function partyMapCountry(map) {
  return typeof map === 'string' && /^[A-Z]{2}$/.test(map) ? map : null;
}
