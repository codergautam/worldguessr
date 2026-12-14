export const PARTY_STREET_IMAGE = '/street1.jpg';

export function partyMapImage(map) {
  return map === 'all' ? '/initialGlobe.png' : PARTY_STREET_IMAGE;
}

// Community slugs can also be two characters. Only official maps send uppercase codes.
export function partyMapCountry(map) {
  return typeof map === 'string' && /^[A-Z]{2}$/.test(map) ? map : null;
}
