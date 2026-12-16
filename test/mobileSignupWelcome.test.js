import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('../mobile/node_modules/expo-secure-store/build/SecureStore.js', () => ({
  setItemAsync: vi.fn(), deleteItemAsync: vi.fn(),
}));
vi.mock('../mobile/src/shared', () => ({ STARTING_ELO: 1000 }));
vi.mock('../mobile/src/services/websocket', () => ({ wsService: { connect: async () => {} } }));
vi.mock('../mobile/src/store/multiplayerStore', () => ({
  useMultiplayerStore: { getState: () => ({ resetAccount: vi.fn() }) },
}));
vi.mock('../mobile/src/components/daily/claimGuestProgress', () => ({
  claimGuestProgressIfAny: async () => {}, resetClaimGuestProgressState: vi.fn(),
}));
vi.mock('../mobile/src/services/api', () => ({
  api: { emailLoginVerify: vi.fn(), setName: vi.fn(), restoreSession: vi.fn() },
}));

const { api } = await import('../mobile/src/services/api');
const { useAuthStore: store } = await import('../mobile/src/store/authStore');
const session = { secret: 'test', username: 'player' };

beforeEach(() => store.setState(store.getInitialState(), true));

it('welcomes only a verified new email account and clears on logout', async () => {
  for (const isNewAccount of [false, true]) {
    api.emailLoginVerify.mockResolvedValue({ ...session, isNewAccount });
    const transitions = [];
    const unsubscribe = store.subscribe(s => {
      if (s.isAuthenticated) transitions.push(s.showSignupWelcome);
    });
    await store.getState().loginWithEmailCode('id', '123456', isNewAccount ? 'player' : undefined, 'client');
    unsubscribe();
    expect(transitions).toEqual([isNewAccount]);
    await store.getState().logout();
  }
  expect(store.getState().showSignupWelcome).toBe(false);
});

it('waits for the first accepted username after social sign-in', async () => {
  api.restoreSession.mockResolvedValue({ ...session, username: '' });
  await store.getState().loginWithSecret(session.secret);
  expect(store.getState().showSignupWelcome).toBe(false);
  for (const response of [{ message: 'Taken' }, { success: true, firstUsername: true }]) {
    api.setName.mockResolvedValue(response);
    await store.getState().setUsername('player');
    expect(store.getState().showSignupWelcome).toBe(!!response.firstUsername);
  }
});
