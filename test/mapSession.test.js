import { afterEach, expect, it, vi } from 'vitest';
import { getHeaders, publishSession } from '../components/auth/auth';
import publicData from '../api/map/publicData.js';

const { findOne, findById, map } = vi.hoisted(() => ({
  findOne: vi.fn(), findById: vi.fn(),
  map: { _id: 'map-id', created_by: 'author', created_at: new Date(), accepted: true },
}));
vi.mock('../models/User.js', () => ({ default: { findOne, findById } }));
vi.mock('../models/Map.js', () => ({ default: {
  findOne: () => ({ select: () => ({ lean: () => ({ cache: async () => map }) }) }),
} }));

afterEach(() => {
  publishSession(null);
  vi.clearAllMocks();
});

it('uses the current session for the map heart', async () => {
  publishSession({ secret: 'current' });
  expect(getHeaders()).toEqual({ Authorization: 'Bearer current' });
  findOne.mockReturnValue({ select: async () => ({ hearted_maps: new Map([['map-id', true]]) }) });
  findById.mockReturnValue({ lean: async () => ({ username: 'Creator' }) });
  const res = { set: vi.fn(), json: vi.fn() };
  await publicData({ query: { slug: 'test-map' }, headers: { authorization: getHeaders().Authorization } }, res);
  expect(res.json.mock.calls[0][0].mapData.hearted).toBe(true);
});

it('falls back to the public map when a saved session has expired', async () => {
  findOne.mockReturnValue({ select: async () => null });
  findById.mockReturnValue({ lean: async () => null });
  const res = { set: vi.fn(), json: vi.fn() };
  await publicData({ query: { slug: 'test-map' }, headers: { authorization: 'Bearer expired' } }, res);
  expect(res.json.mock.calls[0][0].mapData.hearted).toBe(false);
});
