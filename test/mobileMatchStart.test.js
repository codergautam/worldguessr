import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isBlinkTimer } from '../shared/game/blink.js';
import { isLiveDuel, leaveConfirmation } from '../shared/game/leaveConfirmation.js';
import { quizPreview } from '../shared/modes/run.js';
import { usesPanorama } from '../shared/modes/catalog.js';
import { defaultRegion, playChoice, quizOf } from '../shared/modes/client.js';
import { canEndQuizRound, partyQuizOf, partyStartStatus } from '../shared/modes/party.js';

const require = createRequire(import.meta.url);
const ts = require('../mobile/node_modules/typescript');
const compiled = new Map();
const noop = () => {};

// Execute the real screen bodies in Node, retaining state/refs across renders.
// Native children are opaque leaves: these tests check whether a spinner is
// mounted at all, including before effects and native entrance animations run.
function screenHarness(file, options = {}) {
  const state = {
    gameQueued: 'publicDuel', queuedAt: 1234, inGame: false, gameData: null,
    ...options.state,
  };
  const dimensions = { width: 390, height: 844, ...options.dimensions };
  const cells = [];
  let cursor = 0;
  let pendingEffects = [];
  const react = {
    forwardRef: (component) => component,
    useImperativeHandle: (_, create) => { if (options.handle) options.handle.current = create(); },
    memo: (component) => component,
    useCallback: (callback) => callback,
    useMemo: (factory) => factory(),
    useRef: (initial) => {
      const index = cursor++;
      return cells[index] ??= { current: initial };
    },
    useState: (initial) => {
      const index = cursor++;
      cells[index] ??= { value: typeof initial === 'function' ? initial() : initial };
      return [cells[index].value, (next) => {
        cells[index].value = typeof next === 'function' ? next(cells[index].value) : next;
      }];
    },
    useEffect: (effect, deps) => {
      const index = cursor++;
      const prior = cells[index];
      if (!prior || !deps || deps.some((dep, i) => !Object.is(dep, prior.deps[i]))) {
        pendingEffects.push(() => {
          prior?.cleanup?.();
          cells[index] = { deps, cleanup: effect() };
        });
      }
    },
  };
  class AnimatedValue {
    constructor(value) { this.value = value; }
    interpolate() { return this; }
    setValue(value) { this.value = value; }
    stopAnimation() {}
  }
  const animation = { start: noop, stop: noop };
  let pendingAnimations = [];
  const entrance = { delay: () => entrance, duration: () => entrance, reduceMotion: () => entrance };
  const store = Object.assign((selector) => selector(state), { getState: () => state });
  const fixedStore = (values) => (selector) => selector(values);
  const theme = new Proxy({}, { get: () => 8 });
  const navigation = { addListener: vi.fn(() => noop), isFocused: () => true };
  const preventRemove = vi.fn();
  const alert = vi.fn();
  const mocks = {
    react,
    'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': {
      View: 'View', Text: 'Text', Alert: { alert },
      TextInput: 'TextInput', ActivityIndicator: 'ActivityIndicator', KeyboardAvoidingView: 'KeyboardAvoidingView',
      ScrollView: 'ScrollView', Modal: 'Modal', PixelRatio: { roundToNearestPixel: Math.round },
      AppState: { currentState: 'active', addEventListener: () => ({ remove: noop }) },
      StyleSheet: { create: (styles) => styles, absoluteFill: {}, absoluteFillObject: {} },
      useWindowDimensions: () => dimensions,
      Animated: {
        Value: AnimatedValue, View: 'AnimatedView', Text: 'AnimatedText',
        createAnimatedComponent: (component) => `Animated${component}`,
        timing: (value, config) => ({ start: (callback) => {
          pendingAnimations.push(() => {
            value.setValue(config.toValue);
            callback?.({ finished: true });
          });
        }, stop: noop }),
        spring: () => animation, loop: () => animation, sequence: () => animation, delay: noop,
      },
      Easing: { out: (value) => value, cubic: noop, quad: noop, bezier: () => noop },
      Platform: { OS: options.os ?? 'android', select: (values) => values[options.os ?? 'android'] },
    },
    afterInteractions: { runAfterInteractions: (callback) => {
      callback();
      return { cancel: noop };
    } },
    'react-native-reanimated': {
      __esModule: true, default: { View: 'ReanimatedView' },
      FadeIn: entrance, FadeInDown: entrance, FadeOut: entrance, ReduceMotion: { Never: 'never' },
    },
    'react-native-safe-area-context': {
      SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    },
    'expo-router': {
      useRouter: () => ({ back: noop, push: options.push }), useNavigation: () => navigation, useFocusEffect: noop,
      usePreventRemove: preventRemove, useIsFocused: navigation.isFocused,
      Redirect: 'Redirect', useLocalSearchParams: () => options.params ?? { id: 'multiplayer' },
    },
    'expo-image': { Image: 'ExpoImage' },
    'react-native-svg': { __esModule: true, default: 'Svg', Circle: 'Circle' },
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    SfxPressable: { Pressable: 'Pressable' },
    shared: { colors: theme, t: (key) => key, localeString: 'en' },
    theme: { spacing: theme, fontSizes: theme, borderRadius: theme },
    responsive: { isTabletSize: () => false, gameUiScale: () => 1 },
    multiplayerStore: { useMultiplayerStore: store },
    useWebSocket: { useSoloPresence: noop },
    navigation: { dismissAllSafe: vi.fn() },
    rejoinHold: { rejoinPending: () => false, leaveWhenSettled: (fn) => fn() },
    authStore: { useAuthStore: fixedStore({ isAuthenticated: true }) },
    settingsStore: { useSettingsStore: fixedStore({ language: 'en' }) },
    onboardingStore: { useOnboardingStore: fixedStore({ worldStreak: 0 }) },
    websocket: { wsService: { getTimeOffset: () => options.timeOffset ?? 0, ...options.ws } },
    sound: { playSfx: noop, preloadSfx: noop, stopSfx: noop },
    seenLocations: { markSeenLoc: noop },
    repeatGuard: { isOfficialMapSlug: () => false },
    catalog: { usesPanorama },
    useQuizCountry: { useQuizCountry: () => 'DE' },
    client: { defaultRegion, playChoice, quizOf },
    party: { canEndQuizRound, partyQuizOf, partyStartStatus },
    leaveConfirmation: { isLiveDuel, leaveConfirmation },
    useCountryGuesserGame: {
      __esModule: true, default: () => ({}), subModeFromDefaultMode: () => null,
    },
    GameSurface: {
      __esModule: true, default: 'GameSurface', getExpandedMapHeight: (w, h) => h * (w > h ? 0.6 : 0.65),
      useMapClip: () => [0, 0],
      useMapRowHudClearance: () => ({ rowClearRight: 0, rowDrop: 0 }),
    },
    DuelHUD: { __esModule: true, default: 'DuelHUD', BAR_WIDTH: 300, BAR_MAX_FRACTION: 0.45 },
    getMyTeam: { __esModule: true, default: () => undefined },
    // Blink rounds are singleplayer-only; these multiplayer frames never blink.
    blink: { isBlinkTimer: () => false },
    useBlinkPhase: { __esModule: true, default: () => null },
    gameAnalytics: { trackGameRound: noop, trackGameExit: noop },
    ...options.modules,
  };
  const filename = fileURLToPath(new URL(`../mobile/app/${file}`, import.meta.url));
  if (!compiled.has(filename)) {
    compiled.set(filename, ts.transpileModule(readFileSync(filename, 'utf8'), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      fileName: filename,
    }).outputText);
  }
  const loadedModule = { exports: {} };
  runInNewContext(compiled.get(filename), {
    module: loadedModule, exports: loadedModule.exports, Date, performance, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
    require: (specifier) => {
      const name = specifier.split('/').at(-1);
      return mocks[specifier] ?? mocks[name] ?? { __esModule: true, default: name };
    },
  }, { filename });
  return {
    state, dimensions, alert, navigation, preventRemove, dismiss: mocks.navigation.dismissAllSafe, exports: loadedModule.exports,
    render: (props = {}) => {
      cursor = 0;
      let tree = loadedModule.exports[options.exportName ?? "default"](props);
      if (!tree) return tree;
      // GameRoute keeps its screens in one View (the quiz route fades out in a
      // ReanimatedView over the lobby): look through both to the screen.
      const kids = (node) => [node?.props?.children].flat().filter(Boolean);
      if (file === 'game/[id].tsx' && tree.type === 'View' && kids(tree).some((c) => c.type?.name === 'GameScreen' || c.type === 'ReanimatedView')) {
        tree = kids(tree)[0];
        if (tree.type === 'ReanimatedView') tree = kids(tree)[0];
      }
      return ['GameScreen', 'StreetViewWebView'].includes(tree.type?.name) ? tree.type(tree.props) : tree;
    },
    renderChildFirstFrame: (node) => {
      cells.length = 0;
      cursor = 0;
      pendingEffects = [];
      return node.type(node.props);
    },
    flushEffects: () => {
      const effects = pendingEffects;
      pendingEffects = [];
      effects.forEach((effect) => effect());
    },
    finishAnimations: () => {
      const animations = pendingAnimations;
      pendingAnimations = [];
      animations.forEach((finish) => finish());
    },
    unmount: () => cells.forEach((cell) => cell.cleanup?.()),
  };
}

function nodes(tree, type) {
  if (Array.isArray(tree)) return tree.flatMap((child) => nodes(child, type));
  if (!tree || typeof tree !== 'object') return [];
  return [
    ...(tree.type === type || tree.type?.name === type ? [tree] : []),
    ...nodes(tree.props?.children, type),
  ];
}

describe('mobile solo quiz rewards', () => {
  function quizSave(mode = 'states') {
    const auth = { secret: 'me', user: { totalXp: 1000, totalGamesPlayed: 10 }, applyGameResult: vi.fn() };
    const useAuthStore = Object.assign(selector => selector(auth), { getState: () => auth });
    const storeGame = vi.fn().mockResolvedValue({ success: true, rank: 3 });
    const screen = screenHarness('quiz/[mode].tsx', {
      params: { mode }, modules: { authStore: { useAuthStore }, api: { api: { storeGame } } },
    });
    return { auth, storeGame, onRun: nodes(screen.render(), 'QuizWebView')[0].props.onRun };
  }

  it.each([
    ['states', { rounds: [], race: { first: 10, count: 12 } }, 108],
    ['countries', { rounds: [], race: { first: 155, count: 155 } }, 500],
    ['shapes', { rounds: [{ points: 5000 }, { points: 500 }] }, 30],
    ['capitals', { rounds: [{ points: 999 }, { points: 0 }] }, 19],
  ])('applies the saved %s reward once and returns the placement', async (mode, body, xp) => {
    const { auth, storeGame, onRun } = quizSave(mode);
    expect(await onRun(body)).toBe(3);
    expect(storeGame).toHaveBeenCalledExactlyOnceWith('me', body);
    expect(auth.applyGameResult).toHaveBeenCalledExactlyOnceWith({ xp, gamesPlayed: 1 });
  });

  it('keeps a guest run private through cancel and posts it once after sign-in and naming', async () => {
    const auth = { secret: null, user: null, applyGameResult: vi.fn() };
    const useAuthStore = Object.assign(selector => selector(auth), { getState: () => auth });
    const api = {
      quizPreview: vi.fn().mockResolvedValue({ rank: 50 }),
      storeGame: vi.fn().mockResolvedValue({ success: true, rank: 49 }),
    };
    const screen = screenHarness('quiz/[mode].tsx', {
      params: { mode: 'shapes' },
      modules: { authStore: { useAuthStore }, api: { api }, run: { quizPreview }, quizStore: { readBests: async () => ({}) } },
    });
    const render = () => {
      const tree = screen.render();
      screen.flushEffects();
      return nodes(tree, 'AccountSelectSheet')[0].props;
    };
    const report = vi.fn();
    const body = { mode: 'shapes', region: 'all', rounds: Array(10).fill({ points: 5000 }) };
    const run = nodes(screen.render(), 'QuizWebView')[0].props;
    screen.flushEffects();
    api.quizPreview.mockRejectedValueOnce(new Error('offline'));
    run.onPreview(body, report);
    await vi.waitFor(() => expect(report).toHaveBeenCalledWith(undefined, true, 'quizTopError'));
    expect(api.storeGame).not.toHaveBeenCalled();
    run.onRetryPreview();
    await vi.waitFor(() => expect(report).toHaveBeenCalledWith(50, true));
    expect(api.quizPreview).toHaveBeenCalledTimes(2);
    expect(api.quizPreview).toHaveBeenLastCalledWith({ mode: 'shapes', region: 'all', islands: false, value: 50000 });
    run.onClaim();
    const sheet = render();
    expect(sheet.visible).toBe(true);
    sheet.onClose();
    expect(render().visible).toBe(false);
    run.onClaim();
    render();
    auth.secret = 'me';
    auth.user = { totalGamesPlayed: 0, totalXp: 0 };
    render();
    expect(api.storeGame).not.toHaveBeenCalled();
    auth.user.username = 'Alex';
    // The sign-in sheet owns the email welcome and dismisses itself when it finishes.
    const welcome = render();
    expect(welcome.visible).toBe(true);
    welcome.onClose();
    expect(render().visible).toBe(false);
    await vi.waitFor(() => expect(report).toHaveBeenLastCalledWith(49));
    expect(api.storeGame).toHaveBeenCalledExactlyOnceWith('me', body);
    expect(auth.applyGameResult).toHaveBeenCalledExactlyOnceWith({ xp: 200, gamesPlayed: 1 });
  });

  it('does not apply a failed save or a late response to another account', async () => {
    const { auth, storeGame, onRun } = quizSave();
    const body = { rounds: [], race: { first: 12, count: 12 } };
    storeGame.mockRejectedValueOnce(new Error('offline'));
    expect(await onRun(body)).toBeUndefined();
    storeGame.mockResolvedValueOnce({ success: false });
    expect(await onRun(body)).toBeUndefined();
    const saving = onRun(body);
    auth.secret = 'other';
    expect(await saving).toBeUndefined();
    expect(auth.applyGameResult).not.toHaveBeenCalled();
  });

  it('counts both runs when Play Again finishes before the first save responds', async () => {
    const { auth, onRun } = quizSave();
    auth.applyGameResult.mockImplementation(({ xp }) => {
      auth.user = { totalXp: auth.user.totalXp + xp, totalGamesPlayed: auth.user.totalGamesPlayed + 1 };
    });
    const body = { rounds: [], race: { first: 12, count: 12 } };
    await Promise.all([onRun(body), onRun(body)]);
    expect(auth.user).toEqual({ totalXp: 1240, totalGamesPlayed: 12 });
  });

  it('keeps the rank without double counting a race already reflected by a profile refresh', async () => {
    const { auth, onRun } = quizSave();
    const saving = onRun({ rounds: [], race: { first: 12, count: 12 } });
    auth.user = { totalXp: 1120, totalGamesPlayed: 11 };
    expect(await saving).toBe(3);
    expect(auth.applyGameResult).not.toHaveBeenCalled();
  });
});

describe('mobile quiz links', () => {
  async function openQuiz(params) {
    const screen = screenHarness('quiz/[mode].tsx', {
      params, modules: { quizStore: { readBests: async () => ({}) } },
    });
    screen.render();
    screen.flushEffects();
    await Promise.resolve();
    return screen.render();
  }

  it('keeps the chosen board in standby until Play and exits to the hub', async () => {
    const useSoloPresence = vi.fn();
    const screen = screenHarness('quiz/[mode].tsx', {
      params: {}, modules: {
        quizStore: { readBests: async () => ({}) },
        useWebSocket: { useSoloPresence },
        ads: { markGameFinished: noop, runGameInterstitial: async () => {} },
      },
    });
    const hub = { mode: 'states', region: 'CA', islands: false, standby: true, exit: vi.fn() };
    const run = () => nodes(screen.render({ hub }), 'QuizWebView')[0].props;
    expect(run()).toMatchObject({ mode: 'states', region: 'CA', standby: true });
    screen.flushEffects();
    await Promise.resolve();
    expect(run()).toMatchObject({ bests: {}, standby: true });
    hub.standby = false;
    const playing = run();
    expect(playing).toMatchObject({ mode: 'states', region: 'CA', standby: false });
    expect(useSoloPresence).toHaveBeenLastCalledWith(false);
    playing.onReady();
    run();
    expect(useSoloPresence).toHaveBeenLastCalledWith(true);
    playing.onRunEnd();
    run();
    expect(useSoloPresence).toHaveBeenLastCalledWith(false);
    const replay = playing.onPlayAgain();
    run();
    expect(useSoloPresence).toHaveBeenLastCalledWith(false);
    await replay;
    run();
    expect(useSoloPresence).toHaveBeenLastCalledWith(true);
    playing.onExit();
    expect(hub.exit).toHaveBeenCalledOnce();
  });

  it.each(['languages', 'unknown'])('returns %s to the quiz hub', async (mode) => {
    const tree = await openQuiz({ mode });
    expect(nodes(tree, 'QuizWebView')).toHaveLength(0);
    expect(nodes(tree, 'Redirect')[0]?.props.href).toBe('/quiz');
  });

  it.each([
    ['states', undefined, '0', 'DE', false],
    ['states', 'Europe', '1', 'US', false],
    ['states', 'CA', '0', 'CA', false],
    ['countries', 'Europe', undefined, 'Europe', true],
    ['countries', 'all', '1', 'all', true],
  ])('opens the hub board for %s in %s', async (mode, region, islands, board, includeIslands) => {
    const tree = await openQuiz({ mode, region, islands });
    expect(nodes(tree, 'QuizWebView')[0]?.props).toMatchObject({ mode, region: board, islands: includeIslands });
  });
});

function gameHarness(overrides = {}) {
  return screenHarness('game/[id].tsx', {
    timeOffset: 200,
    state: {
      gameQueued: false, inGame: true, leaveGame: vi.fn(), resetGame: vi.fn(),
      gameData: {
        code: 'test', gameId: 'match', state: 'getready', curRound: 1, rounds: 5,
        nextEvtTime: Date.now() + 2900, public: true, duel: false,
        players: [{ id: 'me', username: 'Player' }, { id: 'other', username: 'Opponent' }],
        myId: 'me', locations: [], ...overrides,
      },
    },
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date('2026-09-05T12:00:00Z'));
});
afterEach(() => vi.useRealTimers());

it.each(['ios', 'android'])('holds the join indicator through success and fades the code form on %s', os => {
  const joinPrivateGame = vi.fn(() => {
    screen.state.partyJoin = { requestId: 'join' };
    return true;
  });
  const screen = screenHarness('party/join.tsx', {
    os, state: { verified: true, joinPrivateGame }, modules: { haptics: { haptics: { medium: noop } } },
  });
  const input = nodes(screen.render(), 'TextInput')[0].props;
  const keyboard = { focus: vi.fn(), blur: vi.fn() };
  input.ref.current = keyboard;
  input.onChangeText('123456');
  screen.flushEffects();
  nodes(screen.render(), 'Pressable').at(-1).props.onPress();
  expect(joinPrivateGame).toHaveBeenCalledExactlyOnceWith('123456');
  expect(nodes(screen.render(), 'ActivityIndicator')).toHaveLength(1);
  screen.flushEffects();
  Object.assign(screen.state, { partyJoin: null, joinError: 'Invalid code' });
  const retry = screen.render();
  expect(nodes(retry, 'TextInput')[0].props.value).toBe('123456');
  expect(nodes(retry, 'Pressable').at(-1).props.disabled).toBe(false);
  screen.flushEffects();
  expect(keyboard.blur).not.toHaveBeenCalled();
  nodes(retry, 'Pressable').at(-1).props.onPress();
  Object.assign(screen.state, { partyJoin: null, joinError: null, inGame: true });
  const accepted = screen.render();
  expect(nodes(accepted, 'ActivityIndicator')).toHaveLength(1);
  const form = nodes(accepted, 'AnimatedView')[0];
  expect(nodes(form, 'SiteBackground')).toHaveLength(0);
  expect(form.props.pointerEvents).toBe('none');
  const opacity = form.props.style.find(s => s.opacity != null).opacity;
  expect(opacity.value).toBe(1);
  screen.flushEffects();
  screen.finishAnimations();
  vi.advanceTimersByTime(350);
  expect(keyboard.blur).toHaveBeenCalledOnce();
  expect(keyboard.focus).not.toHaveBeenCalled();
  expect(opacity.value).toBe(0);
  screen.unmount();
});

it('fades a joined lobby over the photo once per room, including roster updates', () => {
  const screen = screenHarness('../src/components/multiplayer/MultiplayerLobby.tsx');
  const game = { gameId: 'room', host: false, code: '123456', mode: 'classic', players: [{ id: 'me' }] };
  const foreground = tree => nodes(tree, 'ReanimatedView').find(view => nodes(view, 'PlayerList').length);
  const initial = foreground(screen.render({ game }));
  expect(initial?.props.entering).toBeDefined();
  expect(nodes(initial, 'SiteBackground')).toHaveLength(0);
  const update = foreground(screen.render({ game: { ...game, players: [...game.players, { id: 'new' }] } }));
  expect(update.key).toBe(initial.key);
  expect(foreground(screen.render({ game: { ...game, gameId: 'other' } })).key).not.toBe(initial.key);
});

it('selects the quiz route before mounting any panorama screen', () => {
  const screen = gameHarness({ mode: 'capitals', public: false, runId: 'quiz-run' });
  expect(screen.render().type.name).toBe('QuizPartyRoute');
});

it('keeps the quiz route through a deliberate leave so the exit fade shows the round', () => {
  const screen = gameHarness({ mode: 'capitals', public: false, runId: 'quiz-run' });
  const route = screen.render();
  expect(route.type.name).toBe('QuizPartyRoute');
  route.props.leftRef.current = true;
  screen.state.gameData = null;
  expect(screen.render().type.name).toBe('QuizPartyRoute');
});

describe('mobile party invitations', () => {
  function invite(url) {
    let onMessage, onUrl;
    const app = { currentState: 'active' };
    const joinPrivateGame = vi.fn(() => true);
    const push = vi.fn();
    const socket = {
      checkingLiveness: true, isVerified: true,
      onMessage: fn => { onMessage = fn; return () => { onMessage = null; }; },
    };
    const linking = {
      getLinkingURL: () => url,
      addEventListener: (_, fn) => { onUrl = fn; return { remove: noop }; },
      parse: value => {
        const u = new URL(value);
        return { path: u.pathname.slice(1), hostname: u.hostname, scheme: u.protocol.slice(0, -1),
          queryParams: Object.fromEntries(u.searchParams) };
      },
    };
    const screen = screenHarness('../src/hooks/useDeepLinkInvite.ts', {
      exportName: 'useDeepLinkInvite', state: { verified: true, joinPrivateGame },
      modules: {
        'react-native': { AppState: app },
        'expo-linking': linking, 'expo-router': { router: { push }, useRootNavigationState: () => ({ key: 'root' }) },
        websocket: { wsService: socket }, partyEntry: { confirmPartyEntry: (_, send) => send() },
      },
    });
    const render = () => { screen.render(); screen.flushEffects(); };
    const resume = () => { socket.checkingLiveness = false; onMessage?.({ type: 'timeSync' }); };
    return { app, screen, joinPrivateGame, push, render, resume, linking, open: url => onUrl({ url }) };
  }

  it.each(['/map?s=rochester-mn&v=50cd0734e', '/map/rochester-mn', '/?map=rochester-mn', '/daily', '/user?u=Test'])(
    'leaves %s to Expo Router on launch and on a second tap', path => {
      const url = 'https://www.worldguessr.com' + path;
      const a = invite(url);
      a.render();
      a.open(url);
      expect(a.push).not.toHaveBeenCalled();
      expect(a.joinPrivateGame).not.toHaveBeenCalled();
      a.screen.unmount();
    },
  );

  it.each(['https://www.worldguessr.com/es/map?s=rochester-mn', 'worldguessr://map/rochester-mn'])(
    'cancels a pending invitation if the player opens %s before reconnecting', url => {
      const a = invite('https://worldguessr.com/?party=391272');
      a.render();
      a.open(url);
      a.resume();
      expect(a.joinPrivateGame).not.toHaveBeenCalled();
      a.screen.unmount();
    },
  );

  it('keeps a queued invite through an auth callback or malformed link', () => {
    const a = invite('https://worldguessr.com/?party=391272');
    a.render();
    a.open('https://worldguessr.com/?code=auth');
    a.open('invalid URL');
    a.resume();
    expect(a.joinPrivateGame).toHaveBeenCalledOnce();
    a.screen.unmount();
  });

  it('defers the latest link until the connection probe and replay settle, then joins once', () => {
    const a = invite('https://worldguessr.com/?party=391272');
    a.render();
    expect(a.joinPrivateGame).not.toHaveBeenCalled();
    a.open('worldguessr://party/123456');
    a.screen.state.rejoiningGame = true;
    a.render();
    a.resume();
    expect(a.joinPrivateGame).not.toHaveBeenCalled();
    a.screen.state.rejoiningGame = false;
    a.render();
    a.resume();
    expect(a.joinPrivateGame.mock.calls).toEqual([['123456', true, undefined]]);
    a.screen.unmount();
  });

  it('holds only the newest different link while an earlier join settles', () => {
    const a = invite(null);
    a.screen.state.partyJoin = { code: '123456' };
    a.render();
    a.resume();
    a.open('worldguessr://party/234567');
    a.open('worldguessr://party/345678');
    expect(a.joinPrivateGame).not.toHaveBeenCalled();
    a.screen.state.partyJoin = null;
    a.render();
    expect(a.joinPrivateGame.mock.calls).toEqual([['345678', true, undefined]]);
    a.screen.unmount();
  });

  it('waits for foreground verification when a URL arrives before the app becomes active', () => {
    const a = invite(null);
    a.render();
    a.resume();
    a.app.currentState = 'inactive';
    a.open('worldguessr://party/391272');
    expect(a.joinPrivateGame).not.toHaveBeenCalled();
    a.app.currentState = 'active';
    a.resume();
    expect(a.joinPrivateGame).toHaveBeenCalledOnce();
    a.screen.state.partyJoin = { code: '391272' };
    a.open('worldguessr://party/391272');
    a.screen.state.partyJoin = null;
    a.resume();
    expect(a.joinPrivateGame).toHaveBeenCalledOnce();
    a.screen.unmount();
  });

  it('retries on the probe reply even if verified never changes and accepts the same URL again', () => {
    const url = 'https://worldguessr.com/?party=391272';
    const a = invite(url);
    a.render();
    a.resume();
    a.resume();
    expect(a.joinPrivateGame).toHaveBeenCalledOnce();
    a.open(url);
    expect(a.joinPrivateGame).toHaveBeenCalledTimes(2);
    a.screen.unmount();
  });

  it.each([
    ['https://worldguessr.com/?party=391272', '/(tabs)/home'],
    ['worldguessr://party/391272', '/(tabs)/home'],
    ['https://worldguessr.com/?party=invalid', '/onboarding/play'],
    ['https://worldguessr.com/', '/onboarding/play'],
  ])('routes a new player on %s without persisting completion', (url, href) => {
    const a = invite(url);
    const page = screenHarness('index.tsx', { modules: {
      'expo-linking': a.linking, 'expo-router': { Redirect: 'Redirect' },
      useDeepLinkInvite: a.screen.exports,
      onboardingStore: { useOnboardingStore: select => select({ loaded: true, completed: false }) },
    } });
    expect(page.render().props.href).toBe(href);
  });
});

it('keeps the dimmed site photo behind the party countdown until the globe paints', () => {
  const screen = screenHarness('../src/components/quiz/QuizPartyGame.tsx', {
    state: { gameData: { gameId: 'room', mode: 'countries', state: 'getready', runId: 'run' } },
  });
  const tree = screen.render({ focused: true });
  expect(nodes(tree, 'SiteBackground')).toHaveLength(1);
  expect(nodes(tree, 'QuizWebView')).toHaveLength(1);
  screen.unmount();
});

it('holds the last quiz frame after leaving clears the game', () => {
  const screen = screenHarness('../src/components/quiz/QuizPartyGame.tsx', {
    state: { gameData: { gameId: 'room', mode: 'countries', state: 'guess', runId: 'run', players: [], myId: 'me' } },
  });
  expect(nodes(screen.render({ focused: true }), 'QuizWebView')[0].props.party.gameData.gameId).toBe('room');
  screen.state.gameData = null;
  const held = nodes(screen.render({ focused: true }), 'QuizWebView');
  expect(held).toHaveLength(1);
  expect(held[0].props.party.gameData.gameId).toBe('room');
  screen.unmount();
});

it('retries missing race snapshots only while focused on that live run', () => {
  const send = vi.fn();
  const game = { gameId: 'room', mode: 'states', state: 'guess', runId: 'run', race: { runId: 'run', needsSync: true } };
  const screen = screenHarness('../src/components/quiz/QuizPartyGame.tsx', {
    state: { gameData: game, verified: true }, ws: { isVerified: true, send, onMessage: () => noop },
  });
  const render = (focused = true) => { screen.render({ focused }); screen.flushEffects(); };
  render();
  vi.advanceTimersByTime(4100);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledWith({ type: 'raceResync', runId: 'run' });
  render(false);
  vi.advanceTimersByTime(3000);
  expect(send).toHaveBeenCalledTimes(2);
  render();
  screen.state.gameData = { ...game, gameId: 'other' };
  vi.advanceTimersByTime(3000);
  screen.state.gameData = { ...game, runId: 'next' };
  vi.advanceTimersByTime(3000);
  screen.state.gameData = { ...game, race: { ...game.race, needsSync: false } };
  render();
  vi.advanceTimersByTime(3000);
  screen.unmount();
  expect(send).toHaveBeenCalledTimes(2);
});

it('skips directly to Home but reveals the panorama when choosing a tutorial', () => {
  for (const [index, mode] of ['country', 'classic', null].entries()) {
    const screen = screenHarness('../src/components/onboarding/WelcomeOverlay.tsx');
    const onSkip = vi.fn();
    const onModeSelected = vi.fn();
    const choices = nodes(screen.render({ visible: true, onSkip, onModeSelected }), 'Pressable');
    choices[index].props.onPress();
    choices[index].props.onPress();
    expect(onSkip).toHaveBeenCalledTimes(mode ? 0 : 1);
    expect(onModeSelected).not.toHaveBeenCalled();
    screen.finishAnimations();
    expect(onModeSelected).toHaveBeenCalledTimes(mode ? 1 : 0);
    if (mode) expect(onModeSelected).toHaveBeenCalledWith(mode);
    screen.unmount();
  }
});

describe('mobile Street View cover', () => {
  function loadPano({ preload, cached = [], inaccessible = false } = {}) {
    const handle = {};
    const screen = screenHarness('../src/components/game/StreetViewWebView.tsx', {
      handle, modules: { 'react-native-webview': { WebView: 'WebView' } },
    });
    const onLoad = vi.fn();
    const render = () => {
      const tree = screen.render({ lat: 1, long: 2, preload, onLoad });
      screen.flushEffects();
      return nodes(tree, 'WebView');
    };
    render();
    const view = render().at(-1).props;
    const frame = { performance: { getEntriesByType: () => cached } };
    let observe;
    frame.PerformanceObserver = class {
      constructor(callback) { observe = (entries) => callback({ getEntries: () => entries }); }
      observe() {}
      disconnect() {}
    };
    let load;
    const postMessage = (data) => view.onMessage({ nativeEvent: { data } });
    runInNewContext(view.source.html.match(/<script>([\s\S]*?)<\/script>/)[1], {
      document: { querySelector: () => ({ contentWindow: inaccessible ? null : frame }) },
      window: { ReactNativeWebView: { postMessage } }, setTimeout, clearTimeout,
      requestAnimationFrame: (fn) => setTimeout(fn, 16),
      addEventListener: (name, fn) => { if (name === 'load') load = fn; },
    });
    load?.();
    view.onLoadEnd?.();
    return { onLoad, handle, postMessage, observe: (entries) => observe(entries) };
  }

  const tile = { name: 'https://streetviewpixels-pa.googleapis.com/v1/tile?zoom=0' };
  it('waits for panorama imagery, ignoring document load, stale messages and UI assets', () => {
    const pano = loadPano();
    expect(pano.onLoad).not.toHaveBeenCalled();
    pano.postMessage('old source');
    pano.observe([{ name: 'https://maps.gstatic.com/icon.png' }]);
    vi.advanceTimersByTime(900);
    expect(pano.onLoad).not.toHaveBeenCalled();
    pano.observe([tile]);
    vi.advanceTimersByTime(200);
    expect(pano.onLoad).not.toHaveBeenCalled();
    // The rest of the burst is still arriving: the embed has not painted yet.
    pano.observe([tile]);
    vi.advanceTimersByTime(200);
    expect(pano.onLoad).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(pano.onLoad).toHaveBeenCalledOnce();
    vi.runAllTimers();
    expect(pano.onLoad).toHaveBeenCalledOnce();
  });

  it('stops waiting for a burst that never goes quiet', () => {
    const pano = loadPano();
    for (let i = 0; i < 7; i++) {
      pano.observe([tile]);
      vi.advanceTimersByTime(200);
    }
    expect(pano.onLoad).not.toHaveBeenCalled();
    for (let i = 0; i < 3; i++) {
      pano.observe([tile]);
      vi.advanceTimersByTime(200);
    }
    expect(pano.onLoad).toHaveBeenCalledOnce();
  });

  it('distinguishes cached and still-loading warm slots', () => {
    const preload = { lat: 3, long: 4 };
    const warm = loadPano({ preload, cached: [tile] });
    vi.advanceTimersByTime(300);
    expect(warm.onLoad).not.toHaveBeenCalled();
    expect(warm.handle.current.commitPreload()).toBe('ready');
    const pending = loadPano({ preload });
    expect(pending.handle.current.commitPreload()).toBe('pending');
    pending.observe([tile]);
    vi.advanceTimersByTime(300);
    expect(pending.onLoad).toHaveBeenCalledOnce();
  });

  it.each([true, false])('unblocks if timing is inaccessible (%s) or no tile arrives', (inaccessible) => {
    const pano = loadPano({ inaccessible });
    vi.advanceTimersByTime(5000);
    expect(pano.onLoad).toHaveBeenCalledOnce();
  });
});

describe('multiplayer back', () => {
  it('leaves immediately but keeps the lobby painted through a single dismissal', () => {
    const screen = gameHarness({ public: false, host: true, state: 'waiting', players: [{ id: 'me' }] });
    const game = screen.state.gameData;
    const lobby = nodes(screen.render(), 'MultiplayerLobby')[0];
    screen.flushEffects();
    screen.state.leaveGame.mockImplementation(() => {
      Object.assign(screen.state, { gameData: null, inGame: false });
    });
    lobby.props.onLeave();
    expect(screen.alert).not.toHaveBeenCalled();
    expect(screen.state.leaveGame).toHaveBeenCalledOnce();
    const exiting = screen.render();
    screen.flushEffects();
    expect(screen.dismiss).toHaveBeenCalledOnce();
    expect(nodes(exiting, 'MultiplayerLobby')[0]?.props.game).toBe(game);
    expect(nodes(exiting, 'TransitionCurtain')[0]?.props.sceneKey).toBe('lobby');
    screen.unmount();
  });

  it('still exits a lobby shut down by the server without retaining its controls', () => {
    const screen = gameHarness({ public: false, state: 'waiting' });
    screen.render();
    screen.flushEffects();
    Object.assign(screen.state, { gameData: null, inGame: false });
    expect(nodes(screen.render(), 'MultiplayerLobby')).toHaveLength(0);
    screen.flushEffects();
    expect(screen.dismiss).toHaveBeenCalled();
    expect(screen.state.leaveGame).not.toHaveBeenCalled();
    screen.unmount();
  });

  it.each([
    { state: 'waiting' },
    { state: 'getready' },
    { state: 'guess', team2v2: true, joinedInProgress: true },
    { state: 'getready', curRound: 2 },
  ])('blocks ranked exits including Android back for %o', (game) => {
    const screen = gameHarness({ ...game, duel: true });
    const tree = screen.render();
    screen.flushEffects();
    const repeat = vi.fn();
    const [guarding, back] = screen.preventRemove.mock.calls.at(-1);
    expect(guarding).toBe(true);
    back({ repeat });
    expect(repeat).not.toHaveBeenCalled();
    expect(screen.alert).not.toHaveBeenCalled();
    expect(screen.state.leaveGame).not.toHaveBeenCalled();
    expect(nodes(tree, 'BackButton')).toHaveLength(0);
    if (game.state === 'waiting') expect(nodes(tree, 'MultiplayerLobby')[0].props.onLeave).toBeUndefined();
    screen.unmount();
  });

  it.each([
    [{ state: 'guess' }, 'leaveMatchWarning', 'leaveGame'],
    [{ public: false, host: true }, 'endMatchWarning', 'resetGame'],
    [{ public: false, host: false }, 'leavePartyWarning', 'leaveGame'],
    [{ public: false, host: true, state: 'waiting' }, 'disbandPartyWarning', 'leaveGame'],
    [{ public: false, host: false, mode: 'capitals', runId: 'quiz' }, 'leavePartyWarning', 'leaveGame'],
  ])('prompts once on tap and Android back for %o', (game, warning, action) => {
    const screen = gameHarness(game);
    const route = screen.render();
    const tree = game.mode ? screen.renderChildFirstFrame(route) : route;
    screen.flushEffects();
    const tap = game.mode ? tree.props.onLeave : game.state === 'waiting'
      ? nodes(tree, 'MultiplayerLobby')[0].props.onLeave
      : nodes(tree, 'BackButton')[0].props.onPress;
    tap();
    expect(screen.alert).toHaveBeenCalledTimes(1);
    expect(screen.alert.mock.calls[0][1]).toBe(warning);
    expect(screen.alert.mock.calls[0][2][0].style).toBe('cancel');
    const repeat = vi.fn();
    const [guarding, back] = screen.preventRemove.mock.calls.at(-1);
    expect(guarding).toBe(true);
    back({ data: { action: { type: 'GO_BACK' } }, repeat });
    expect(repeat).not.toHaveBeenCalled();
    expect(screen.alert).toHaveBeenCalledTimes(2);
    expect(screen.alert.mock.calls[1][1]).toBe(warning);
    expect(screen.state.leaveGame).not.toHaveBeenCalled();
    expect(screen.state.resetGame).not.toHaveBeenCalled();
    screen.alert.mock.calls[1][2][1].onPress();
    expect(screen.state[action]).toHaveBeenCalledOnce();
    screen.unmount();
  });

  it.each([
    ['waiting', { state: 'getready' }],
    ['guess', { state: 'waiting' }],
    ['guess', { gameId: 'new-room' }],
    ['guess', { runId: 'new-run' }],
    ['guess', { host: false }],
  ])('ignores stale confirmation from %s after %o', (state, update) => {
    const screen = gameHarness({ public: false, host: true, state });
    const tree = screen.render();
    if (state === 'waiting') nodes(tree, 'MultiplayerLobby')[0].props.onLeave();
    else nodes(tree, 'BackButton')[0].props.onPress();
    screen.state.gameData = { ...screen.state.gameData, ...update };
    screen.alert.mock.calls[0][2][1].onPress();
    expect(screen.state.leaveGame).not.toHaveBeenCalled();
    expect(screen.state.resetGame).not.toHaveBeenCalled();
  });

  it('checks the current host and round before passing an end request from the quiz to the server', () => {
    const send = vi.fn();
    const game = {
      mode: 'capitals', gameId: 'room', runId: 'run', ready: true, host: true, public: false, state: 'guess',
      myId: 'me', players: [{ id: 'me', final: true }], curRound: 2,
      timePerRound: 86_400_000, nextEvtTime: Date.now() + 86_400_000,
    };
    const screen = screenHarness('../src/components/quiz/QuizPartyGame.tsx', {
      state: { gameData: game, verified: true }, ws: { isVerified: true, send, timeOffset: 0 },
    });
    const { onPartyIntent } = nodes(screen.render({ focused: true }), 'QuizWebView')[0].props;
    const end = () => onPartyIntent('room', 'run', { type: 'forceEndRound', runId: 'run', round: 2 });
    for (const change of [{ host: false }, { public: true }, { runId: 'next' }, { curRound: 3 }, { mode: 'states' }, { timePerRound: 30_000 }]) {
      screen.state.gameData = { ...game, ...change };
      end();
    }
    expect(send).not.toHaveBeenCalled();
    screen.state.gameData = game;
    end();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      type: 'forceEndRound', gameId: 'room', runId: 'run', expectedPhase: 'guess', round: 2,
    }));
  });

  it('sends Shapes finds through the race bridge and ignores pins and repeated picks', () => {
    const send = vi.fn(() => true);
    const game = {
      mode: 'shapes', gameId: 'room', runId: 'run', ready: true, state: 'guess',
      myId: 'me', players: [{ id: 'me' }], curRound: 1,
      race: {
        runId: 'run', raceCount: 2, order: ['BR', 'FR'], seats: [{ id: 'me' }], progress: { me: 0 },
        startAt: Date.now() - 1000, deadlineAt: Date.now() + 60_000,
      },
    };
    const screen = screenHarness('../src/components/quiz/QuizPartyGame.tsx', {
      state: { gameData: game, verified: true }, ws: { isVerified: true, send, timeOffset: 0 },
    });
    const { onPartyIntent } = nodes(screen.render({ focused: true }), 'QuizWebView')[0].props;
    const pick = { type: 'racePick', runId: 'run', index: 0, choice: 'BR' };
    onPartyIntent('room', 'run', { type: 'place', runId: 'run', round: 1, final: true, latLong: [0, 0] });
    onPartyIntent('room', 'run', pick);
    onPartyIntent('room', 'run', pick);
    expect(send.mock.calls).toEqual([[pick]]);
  });

  it('keeps a finished quiz in the WebView even if an old review intent arrives', () => {
    const push = vi.fn();
    const game = {
      mode: 'capitals', gameId: 'room', runId: 'run', host: false, state: 'end',
      myId: 'me', players: [{ id: 'me', score: 4500 }],
      roundHistory: [{ round: 1, location: { mode: 'capitals', country: 'FR' }, players: {} }],
    };
    const screen = screenHarness('../src/components/quiz/QuizPartyGame.tsx', { state: { gameData: game }, push });
    const { onPartyIntent } = nodes(screen.render({ focused: true }), 'QuizWebView')[0].props;
    const review = () => onPartyIntent('room', 'run', { type: 'reviewRounds', runId: 'run' });
    review();
    expect(push).not.toHaveBeenCalled();
    expect(nodes(screen.render({ focused: true }), 'QuizWebView')[0].props.party.gameData).toBe(game);
  });

  it.each([null, 'run'])('keeps Back on the quiz screen with run ID %s', (runId) => {
    const screen = screenHarness('../src/components/quiz/QuizPartyGame.tsx', {
      state: { gameData: { mode: 'capitals', state: 'getready', runId } },
    });
    const onLeave = vi.fn();
    const tree = screen.render({ focused: true, onLeave });
    expect(nodes(tree, 'BackButton')).toHaveLength(1);
    nodes(tree, 'BackButton')[0].props.onPress();
    expect(onLeave).toHaveBeenCalledOnce();
  });
});

describe('mobile match intro layering', () => {
  function pathTo(node, type, parents = []) {
    if (Array.isArray(node)) {
      for (const child of node) {
        const path = pathTo(child, type, parents);
        if (path) return path;
      }
    }
    if (!node || typeof node !== 'object') return null;
    if (node.type === type) return [...parents, node];
    return pathTo(node.props?.children, type, [...parents, node]);
  }

  function opacityOf(path) {
    expect(path).not.toBeNull();
    return path.flatMap((node) => [node.props?.style, { opacity: node.props?.opacity }].flat(Infinity))
      .filter((style) => style?.opacity != null)
      .reduce((opacity, style) => opacity * (typeof style.opacity === 'number' ? style.opacity : style.opacity.value), 1);
  }

  function renderWithEffects(screen) {
    const tree = screen.render();
    screen.flushEffects();
    return tree;
  }

  it.each([390, 900])('fades only the 2v2 search content in at width %i', (width) => {
    const screen = screenHarness('queue.tsx', { dimensions: { width }, state: { gameQueued: '2v2' } });
    const tree = renderWithEffects(screen);
    expect(opacityOf(pathTo(tree, 'BackButton'))).toBe(1);
    expect(opacityOf(pathTo(tree, 'ExpoImage'))).toBe(0);
    screen.finishAnimations();
    expect(opacityOf(pathTo(tree, 'ExpoImage'))).toBe(1);
    screen.unmount();
  });

  function mountGame(overrides) {
    const screen = gameHarness({
      locations: [{ lat: 40, long: -73 }], timePerRound: 60, ...overrides,
    });
    renderWithEffects(screen);
    renderWithEffects(screen);
    return screen;
  }

  it.each([false, true])('shows the intro on the first waiting-to-getready frame while preloading invisibly (duel=%s)', (duel) => {
    const screen = mountGame({ state: 'waiting', curRound: 0, duel, locations: [] });
    screen.state.gameData = {
      ...screen.state.gameData, state: 'getready', curRound: 1,
      locations: [{ lat: 40, long: -73 }],
    };
    const cover = duel ? 'GetReadyOverlay' : 'GameLoadingOverlay';
    expect(opacityOf(pathTo(renderWithEffects(screen), cover))).toBe(1);
    renderWithEffects(screen);
    const tree = renderWithEffects(screen);
    const [pano] = nodes(tree, 'StreetViewWebView');
    expect(pano).toBeDefined();
    expect(pano.props.showInitialLoader).toBe(false);
    expect(opacityOf(pathTo(tree, 'StreetViewWebView'))).toBe(0);
    expect(opacityOf(pathTo(tree, cover))).toBe(1);
    if (duel) expect(nodes(tree, 'BackButton')).toHaveLength(0);
    else expect(opacityOf(pathTo(tree, 'BackButton'))).toBe(1);
    // A stale/in-flight scene fade must not expose the native WebView itself.
    for (const node of pathTo(tree, 'StreetViewWebView')) {
      for (const style of [node.props?.style].flat(Infinity)) style?.opacity?.setValue?.(1);
    }
    expect(opacityOf(pathTo(tree, 'StreetViewWebView'))).toBe(0);
    pano.props.onLoad();
    expect(opacityOf(pathTo(renderWithEffects(screen), 'StreetViewWebView'))).toBe(0);
    screen.unmount();
  });

  it.each([
    { duel: false, loaded: true }, { duel: false, loaded: false },
    { duel: true, loaded: true }, { duel: true, loaded: false },
  ])('keeps the intro above the scene until its ready reveal finishes (duel=$duel, loaded=$loaded)', ({ duel, loaded }) => {
    const screen = mountGame({ duel });
    const [pano] = nodes(screen.render(), 'StreetViewWebView');
    if (loaded) {
      pano.props.onLoad();
      renderWithEffects(screen);
    }
    screen.state.gameData = { ...screen.state.gameData, state: 'guess', nextEvtTime: Date.now() + 60200 };
    let tree = renderWithEffects(screen);
    const cover = duel ? 'GetReadyOverlay' : 'GameLoadingOverlay';
    expect(opacityOf(pathTo(tree, cover))).toBe(1);
    if (duel) {
      expect(nodes(tree, 'GameLoadingOverlay')).toHaveLength(0);
      expect(nodes(tree, 'GetReadyOverlay')[0].props.nextEvtTime).toBe(0);
    } else {
      expect(nodes(tree, 'GameLoadingOverlay')[0].props.countdown).toBe(0);
    }
    if (!loaded) {
      expect(opacityOf(pathTo(tree, 'StreetViewWebView'))).toBe(0);
      vi.advanceTimersByTime(50);
      pano.props.onLoad();
      tree = renderWithEffects(screen);
      expect(opacityOf(pathTo(tree, cover))).toBe(1);
    }
    vi.advanceTimersByTime(400);
    screen.finishAnimations();
    tree = renderWithEffects(screen);
    expect(nodes(tree, 'GetReadyOverlay')).toHaveLength(0);
    expect(nodes(tree, 'GameLoadingOverlay')).toHaveLength(0);
    expect(opacityOf(pathTo(tree, 'StreetViewWebView'))).toBe(1);
    if (duel) expect(nodes(tree, 'BackButton')).toHaveLength(0);
    else expect(opacityOf(pathTo(tree, 'BackButton'))).toBe(1);
    screen.unmount();
  });

  it.each([false, true])('uses a real loading cover when joining guess directly (duel=%s)', (duel) => {
    const screen = mountGame({ duel, state: 'guess', joinedInProgress: true });
    const tree = screen.render();
    expect(nodes(tree, 'GetReadyOverlay')).toHaveLength(0);
    expect(nodes(tree, 'GameLoadingOverlay')[0].props.countdown).toBeUndefined();
    expect(opacityOf(pathTo(tree, 'GameLoadingOverlay'))).toBe(1);
    expect(opacityOf(pathTo(tree, 'StreetViewWebView'))).toBe(0);
    screen.unmount();
  });

  it.each([false, true])('keeps compact landscape Guess controls clear of reload (2v2=%s)', (team2v2) => {
    const screen = mountGame({ duel: true, state: 'guess', team2v2 });
    Object.assign(screen.dimensions, { width: 568, height: 320 });
    nodes(screen.render(), 'StreetViewWebView')[0].props.onLoad();
    renderWithEffects(screen);
    vi.advanceTimersByTime(400);
    screen.finishAnimations();
    const game = renderWithEffects(screen);
    const guess = nodes(game, 'Pressable').find((p) => nodes(p, 'Text').some((t) => t.props.children === 'guess'));
    guess.props.onPress();
    const tree = screen.render();
    const flatten = (node) => Object.assign({}, ...[node.props.style].flat(Infinity));
    expect(nodes(tree, 'BackButton')).toHaveLength(0);
    const reload = flatten(pathTo(tree, 'ReloadButton').at(-2));
    const row = nodes(tree, 'AnimatedView').map(flatten).find((s) => s.zIndex === 1500 && s.flexDirection === 'row');
    expect(row.paddingRight ?? row.paddingHorizontal).toBeGreaterThan(reload.paddingRight + 44);
    screen.unmount();
  });

  it('keeps the outgoing panorama visible while the next round preloads behind its answer map', () => {
    const screen = mountGame({ state: 'guess' });
    nodes(screen.render(), 'StreetViewWebView')[0].props.onLoad();
    renderWithEffects(screen);
    vi.advanceTimersByTime(400);
    screen.finishAnimations();
    expect(opacityOf(pathTo(renderWithEffects(screen), 'StreetViewWebView'))).toBe(1);

    screen.state.gameData = {
      ...screen.state.gameData, state: 'getready', curRound: 2,
      locations: [...screen.state.gameData.locations, { lat: 41, long: -74 }],
    };
    expect(opacityOf(pathTo(renderWithEffects(screen), 'StreetViewWebView'))).toBe(1);
    renderWithEffects(screen);
    const tree = renderWithEffects(screen);
    expect(nodes(tree, 'StreetViewWebView')[0].props.lat).toBe(41);
    expect(nodes(tree, 'StreetViewWebView')[0].props.covered).toBe(true);
    expect(opacityOf(pathTo(tree, 'StreetViewWebView'))).toBe(1);
    expect(nodes(tree, 'GetReadyOverlay')).toHaveLength(0);
    expect(nodes(tree, 'GameLoadingOverlay')).toHaveLength(0);
    screen.unmount();
  });
});
describe('mobile queue screen presentation latch', () => {
  it.each(['ios', 'android'])('uses the same 2v2 backdrop through search and VS on %s', (os) => {
    const queue = screenHarness('queue.tsx', { os, state: { gameQueued: '2v2' } });
    const intro = screenHarness('../src/components/multiplayer/GetReadyOverlay.tsx', { os });
    const vs = intro.render({
      team2v2: true, nextEvtTime: Date.now() + 5000, timeOffset: 0,
      round: 1, totalRounds: 5, generated: 5,
    });
    // Android already has the photo beneath the transparent game route.
    for (const tree of [queue.render(), vs]) {
      expect(nodes(tree, 'SiteBackground')).toHaveLength(os === 'ios' ? 1 : 0);
    }
  });

  it('shows the 2v2 search in place and restores the lobby on cancel', () => {
    const screen = screenHarness('game/[id].tsx', {
      state: { gameQueued: '2v2', queueStage: 'opponents', inGame: false, gameData: null },
    });
    expect(nodes(screen.render(), 'queue')).toHaveLength(1);
    Object.assign(screen.state, {
      gameQueued: false, queueStage: null, inGame: true,
      gameData: { state: 'waiting', public: false, is2v2Lobby: true, players: [] },
    });
    expect(nodes(screen.render(), 'MultiplayerLobby')).toHaveLength(1);
  });

  it('keeps the search through public seating and goes straight to VS on getready', () => {
    const screen = gameHarness({ duel: true, team2v2: true, state: 'waiting' });
    expect(nodes(screen.render(), 'queue')).toHaveLength(1);
    screen.state.gameData.state = 'getready';
    const tree = screen.render();
    expect(nodes(tree, 'GetReadyOverlay')).toHaveLength(1);
    expect(nodes(tree, 'MultiplayerLobby')).toHaveLength(0);
    expect(nodes(tree, 'GameLoadingOverlay')).toHaveLength(0);
  });

  it('uses the ranked 2v2 presentation when the first rendered frame is already assigned', () => {
    const screen = screenHarness('queue.tsx', { state: {
      inGame: true, gameQueued: false, queuedAt: null,
      gameData: { state: 'waiting', public: true, team2v2: true },
    } });
    expect(nodes(screen.render(), 'Text').some((node) => node.props.children === 'TWOVTWO')).toBe(true);
  });

  it.each([
    { mode: 'publicDuel', label: 'RANKEDDUEL' },
    { mode: '2v2', label: 'TWOVTWO' },
  ])('preserves an already visible $mode search and its clock during assignment', ({ mode, label }) => {
    const screen = screenHarness('queue.tsx', { state: { gameQueued: mode } });
    screen.render();
    screen.flushEffects();
    vi.advanceTimersByTime(1800);
    const before = screen.render();
    const anchor = nodes(before, 'ElapsedClock')[0].props.anchor;
    expect(anchor).not.toBeNull();
    Object.assign(screen.state, { gameQueued: false, queuedAt: null, inGame: true, gameData: { state: 'getready' } });
    const after = screen.render();
    expect(nodes(after, 'ExpoImage')).toHaveLength(1);
    expect(nodes(after, 'Text').some((node) => node.props.children === label)).toBe(true);
    expect(nodes(after, 'ElapsedClock')[0].props.anchor).toBe(anchor);
    screen.unmount();
  });
});

describe('mobile countdown first frame', () => {
  it.each([0, 2.7])('renders %ss from the provided clock without inventing a fresh 5', (seconds) => {
    const screen = screenHarness('../src/components/ui/MatchCountdown.tsx');
    const tree = screen.render({ seconds });
    expect(nodes(tree, 'AnimatedText')[0].props.children).toBe(Math.ceil(seconds));
    // Interpolation is a native leaf in this harness; inspect its source value.
    expect(nodes(tree, 'AnimatedCircle')[0].props.strokeDashoffset.value).toBe(seconds / 5);
  });

  it.each([0, 2.7])('starts the ranked countdown number at the actual %ss remaining', (seconds) => {
    const screen = screenHarness('../src/components/multiplayer/GetReadyOverlay.tsx');
    const tree = screen.render({
      nextEvtTime: Date.now() + 200 + seconds * 1000, timeOffset: 200,
      round: 1, totalRounds: 5, generated: 5,
    });
    const [countdown] = nodes(tree, 'Countdown');
    expect(countdown.props.seconds).toBe(seconds);
    const counter = screen.renderChildFirstFrame(countdown);
    expect(nodes(counter, 'Text')[0].props.children).toBe(Math.ceil(seconds));
  });
});

describe('mobile first game frame', () => {
  it('keeps only the backdrop during a 2v2 teardown before navigation settles', () => {
    const tree = screenHarness('game/[id].tsx', {
      state: { gameQueued: '2v2', inGame: false, gameData: null },
    }).render();
    expect(nodes(tree, 'SiteBackground')).toHaveLength(1);
    expect(nodes(tree, 'GameLoadingOverlay')).toHaveLength(0);
  });

  it.each([false, true])('shows the actual round-1 countdown before effects (joinedInProgress=%s)', (joinedInProgress) => {
    const tree = gameHarness({ joinedInProgress }).render();
    const [overlay] = nodes(tree, 'GameLoadingOverlay');
    expect(overlay).toBeDefined();
    expect(overlay.props.countdown).toBe(2.7);
    expect(overlay.props.interactive).toBe(true);
  });

  it.each([false, true])('mounts only the ranked matchup cover during getready (joinedInProgress=%s)', (joinedInProgress) => {
    const tree = gameHarness({ duel: true, joinedInProgress }).render();
    expect(nodes(tree, 'GetReadyOverlay')).toHaveLength(1);
    expect(nodes(tree, 'GameLoadingOverlay')).toHaveLength(0);
  });

  it('keeps a plain loading cover when reconnecting during an active round', () => {
    const tree = gameHarness({ state: 'guess', curRound: 2, duel: true, joinedInProgress: true }).render();
    const [overlay] = nodes(tree, 'GameLoadingOverlay');
    expect(overlay).toBeDefined();
    expect(overlay.props.countdown).toBeUndefined();
    expect(overlay.props.interactive).toBe(true);
    expect(nodes(tree, 'GetReadyOverlay')).toHaveLength(0);
  });
});

it('starts a fresh native singleplayer round with the saved movement and Blink settings', () => {
  const save = vi.fn();
  const screen = screenHarness('game/[id].tsx', {
    params: { id: 'singleplayer', map: 'JP', rounds: '5', mode: 'world' },
    state: { gameQueued: false },
    modules: {
      settingsStore: { useSettingsStore: selector => selector({
        singleplayer: { svMode: 'nmpz', timerEnabled: true, timerDuration: 0.1 },
        setSingleplayer: save,
      }) },
      blink: { isBlinkTimer },
      useBlinkPhase: { __esModule: true, default: options => options },
    },
  });
  const tree = screen.render();
  expect(nodes(tree, 'GameSurface')[0].props).toMatchObject({
    roundKey: 'JP-1', nm: true, npz: true, blink: { enabled: true, revealMs: 100 },
  });
  const options = nodes(tree, 'MapSelectorModal')[0].props;
  options.onTimerToggle(false);
  options.onTimerDurationChange(40);
  options.onSvModeChange('noMove');
  expect(save.mock.calls).toEqual([[{ timerEnabled: false }], [{ timerDuration: 40 }], [{ svMode: 'noMove' }]]);
});
