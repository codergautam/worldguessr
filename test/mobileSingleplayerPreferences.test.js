import { beforeEach, expect, it, vi } from 'vitest';
import { useSettingsStore } from '../mobile/src/store/settingsStore.ts';

const disk = vi.hoisted(() => new Map());
vi.mock('../mobile/node_modules/@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async key => disk.get(key) ?? null,
    setItem: async (key, value) => disk.set(key, value),
  },
}));
vi.mock('../mobile/src/shared/locale', () => ({ getDeviceLanguage: () => 'en', setLocaleLanguage: () => {} }));
vi.mock('../mobile/src/shared/units', () => ({ getDeviceUnits: () => 'metric' }));

const settings = useSettingsStore.getState;
beforeEach(async () => {
  disk.clear();
  await settings().loadSettings();
});

it('restores the map, movement and fractional Blink duration after a restart', async () => {
  const defaults = settings().singleplayer;
  expect(defaults).toMatchObject({ map: 'all', svMode: 'moving', timerEnabled: false, timerDuration: 30 });
  settings().setSingleplayer({ map: 'cities', mapName: 'Cities' });
  settings().setSingleplayer({ svMode: 'nmpz', timerEnabled: true, timerDuration: 0.1 });
  settings().setUnits('imperial');
  useSettingsStore.setState({ singleplayer: defaults });
  await settings().loadSettings();
  expect(settings().singleplayer).toEqual({
    map: 'cities', mapName: 'Cities', svMode: 'nmpz', timerEnabled: true, timerDuration: 0.1,
  });
});

it('remembers a disabled timer and clears the previous map name on World', async () => {
  settings().setSingleplayer({ map: 'JP', mapName: 'Japan', svMode: 'noMove', timerEnabled: true, timerDuration: 40 });
  settings().setSingleplayer({ timerEnabled: false });
  settings().setSingleplayer({ map: 'all', mapName: undefined });
  await settings().loadSettings();
  expect(settings().singleplayer).toEqual({ map: 'all', svMode: 'noMove', timerEnabled: false, timerDuration: 40 });
});
