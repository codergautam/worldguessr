import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { qrMatrix, qrSvgPath } from '../shared/qr/qrCode.js';

// The lobby QR code carries the same invite link the copy button gives, so a
// scan lands where a pasted link does. These tests pin that link, the builds
// that must not offer a code, and the encoder's output.

async function loadPartyLink(env = {}, origin = 'https://www.worldguessr.com') {
  vi.resetModules();
  for (const key of ['COOLMATH', 'POKI', 'DUCKMATH', '6X', 'GAMEDISTRIBUTION', 'SCHOOLGUESSR', 'DOMAIN']) {
    vi.stubEnv(`NEXT_PUBLIC_${key}`, env[`NEXT_PUBLIC_${key}`] ?? '');
  }
  vi.stubGlobal('window', { location: new URL(origin) });
  return import('../components/utils/partyLink.js');
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('party invite availability', () => {
  const party = { public: false, code: 123456, state: 'waiting', players: [{ id: 'host' }] };

  it('counts reserved seats and allows sharing again when a seat opens', async () => {
    const { partyInviteStatus } = await loadPartyLink();
    const players = [...party.players, { id: 'guest', disconnected: true }];
    for (const capacity of [{ is2v2Lobby: true }, { maxPlayers: 2 }]) {
      expect(partyInviteStatus({ ...party, ...capacity, players })).toMatchObject({ partyFull: true, canShare: false });
      expect(partyInviteStatus({ ...party, ...capacity }).canShare).toBe(true);
    }
    expect(partyInviteStatus({ ...party, players }).canShare).toBe(true);
  });

  it('rejects locked, public and incomplete rooms and respects quiz join rules', async () => {
    const { partyInviteStatus } = await loadPartyLink();
    for (const change of [{ locked: true }, { public: true }, { public: undefined }, { code: null }]) {
      expect(partyInviteStatus({ ...party, ...change }).canShare).toBe(false);
    }
    expect(partyInviteStatus({ ...party, mode: 'capitals' }).canShare).toBe(true);
    expect(partyInviteStatus({ ...party, mode: 'capitals', state: 'guess' }).canShare).toBe(false);
    expect(partyInviteStatus({ ...party, state: 'guess' }).canShare).toBe(true);
  });
});

describe('party QR availability', () => {
  it.each(['worldguessr.com', 'www.worldguessr.com'])('allows direct visits to %s only', async (host) => {
    const { canShowPartyQr } = await loadPartyLink({}, `https://${host}`);
    expect(canShowPartyQr(false)).toBe(true);
    expect(canShowPartyQr(true)).toBe(false);
    window.location.search = '?crazygames=true';
    expect(canShowPartyQr(false)).toBe(false);
    window.location.search = '';
    window.CrazyGames = {};
    expect(canShowPartyQr(false)).toBe(false);
    delete window.CrazyGames;
    window.top = {};
    window.location.ancestorOrigins = ['https://www.coolmathgames.com'];
    expect(canShowPartyQr(false)).toBe(false);
  });

  it.each(['COOLMATH', 'POKI', 'DUCKMATH', '6X', 'GAMEDISTRIBUTION', 'SCHOOLGUESSR'])('excludes the %s build even on the main domain', async (flag) => {
    const { canShowPartyQr } = await loadPartyLink({ [`NEXT_PUBLIC_${flag}`]: 'true' });
    expect(canShowPartyQr(false)).toBe(false);
  });

  it.each(['localhost', '127.0.0.1', '[::1]'])('allows direct development visits to %s', async (host) => {
    vi.stubEnv('NODE_ENV', 'development');
    const { canShowPartyQr } = await loadPartyLink({}, `http://${host}:3000`);
    expect(canShowPartyQr(false)).toBe(true);
    expect(canShowPartyQr(true)).toBe(false);
    vi.stubEnv('NODE_ENV', 'production');
    expect(canShowPartyQr(false)).toBe(false);
  });

  it('excludes other hosts', async () => {
    const { canShowPartyQr } = await loadPartyLink({}, 'https://portal.example');
    expect(canShowPartyQr(false)).toBe(false);
  });
});

describe('party invite link in the QR code', () => {
  it('is the site link with the game code, in the shape the mobile app reads', async () => {
    const { getPartyLink, SHARES_CODE_ONLY } = await loadPartyLink();
    const link = getPartyLink(123456, false);
    expect(SHARES_CODE_ONLY).toBe(false);
    expect(link).toBe('https://www.worldguessr.com?party=123456');
    // Web (home.js) and the app's deep link handler read the party query value.
    expect(new URL(link).searchParams.get('party')).toBe('123456');
    // The app's Join box reads a pasted link with this pattern.
    expect(/party=(\d{6})/.exec(link)?.[1]).toBe('123456');
  });

  it('uses NEXT_PUBLIC_DOMAIN when it is set', async () => {
    const { getPartyLink } = await loadPartyLink({ NEXT_PUBLIC_DOMAIN: 'https://example.test' }, 'http://localhost:3000');
    expect(getPartyLink(654321, false)).toBe('https://example.test?party=654321');
  });

  it.each([
    ['CoolMath', { NEXT_PUBLIC_COOLMATH: 'true' }],
    ['Poki', { NEXT_PUBLIC_POKI: 'true' }],
    ['DuckMath', { NEXT_PUBLIC_POKI: 'true', NEXT_PUBLIC_DUCKMATH: 'true' }],
    ['6x', { NEXT_PUBLIC_6X: 'true' }],
    ['GameDistribution', { NEXT_PUBLIC_GAMEDISTRIBUTION: 'true' }],
  ])('shares the bare code, so offers no QR code, on the %s build', async (_name, env) => {
    const { getPartyLink, SHARES_CODE_ONLY } = await loadPartyLink(env, 'https://portal-file-host.example');
    expect(SHARES_CODE_ONLY).toBe(true);
    expect(getPartyLink(123456, false)).toBe(123456);
  });
});

const picture = (text) => qrMatrix(text).map((row) => row.map((dark) => (dark ? '#' : '.')).join(''));

describe('qrMatrix', () => {
  // Both expected codes were checked module by module against Kazuhiko Arase's
  // QRCode library (the reference JavaScript encoder) before they were pinned.
  it('encodes the invite link (version 3, one block)', () => {
    expect(picture('https://www.worldguessr.com?party=123456')).toEqual([
      '#######....##.#....##.#######',
      '#.....#......#.#.##.#.#.....#',
      '#.###.#.##..#.#...##..#.###.#',
      '#.###.#.##..##.####.#.#.###.#',
      '#.###.#.#.#.#.#..####.#.###.#',
      '#.....#.#..#..####..#.#.....#',
      '#######.#.#.#.#.#.#.#.#######',
      '........##.##..#..##.........',
      '#.#####..##.##.###..#.#####..',
      '..##.#.#.##.#.#...###.###...#',
      '##.####.##.##.#####.#........',
      '##.#...##..#..###...#.##.#.#.',
      '.#....##..#..#..##.......##..',
      '###.#....##...#..######.#...#',
      '.#.##.###..#.#####..#.##.##..',
      '...##..##..##..#....#.###..#.',
      '..##.##...##....##..#..#.##..',
      '#.#.##...#..##..#####.###.#.#',
      '#.#.####..######....##.#..#..',
      '#...##.#...#.#.##..######..#.',
      '#.....###.....#####.#####.###',
      '........##.##...##..#...#####',
      '#######..##.#..#.#.##.#.###..',
      '#.....#.#####.#....##...#..#.',
      '#.###.#.##.....###..#####.###',
      '#.###.#.#.#####.#......#.####',
      '#.###.#.###.#####.##.#######.',
      '#.....#...##.#.#..#.#.##.#.#.',
      '#######.#......#.#.#.#.####..',
    ]);
  });

  it('encodes a long link (version 6, four interleaved blocks)', () => {
    const rows = picture('https://www.crazygames.com/game/worldguessr?utm_source=invite&czy_invite=true&roomId=worldguessr-123456');
    expect(rows).toHaveLength(41);
    expect(createHash('sha256').update(rows.join('\n')).digest('hex'))
      .toBe('2988e77f73d998503edee868eddb7c929c8ba8d8bcb5159fca11e54f966964e4');
  });

  it('returns null for a text too long for a code', () => {
    expect(qrMatrix('x'.repeat(134))).not.toBeNull();
    expect(qrMatrix('x'.repeat(135))).toBeNull();
    expect(qrSvgPath('x'.repeat(135))).toBeNull();
  });

  it('counts text in UTF-8 bytes', () => {
    // 67 two-byte letters are 134 bytes, the limit; one more is too long.
    expect(qrMatrix('é'.repeat(67))).not.toBeNull();
    expect(qrMatrix('é'.repeat(68))).toBeNull();
  });

  it('draws one square per dark module inside a 4 module margin', () => {
    const text = 'https://www.worldguessr.com?party=123456';
    const { size, path } = qrSvgPath(text);
    expect(size).toBe(29 + 8);
    expect(path.startsWith('M4 4h1v1h-1z')).toBe(true);
    expect(path.split('M').length - 1).toBe(qrMatrix(text).flat().filter(Boolean).length);
  });
});
