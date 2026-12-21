import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';

const ts = createRequire(import.meta.url)('../mobile/node_modules/typescript');
const { outputText } = ts.transpileModule(
  readFileSync(new URL('../mobile/src/services/sound.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
);

function boot(os) {
  const settings = { musicVolume: 0.5, sfxVolume: 0 };
  const setAudioModeAsync = vi.fn(async () => {});
  const player = {
    addListener: (_, fn) => { player.status = fn; },
    replace: vi.fn(), play: vi.fn(), playing: false,
  };
  let changed;
  const modules = {
    'react-native': { Platform: { OS: os }, AppState: { addEventListener() {} } },
    'expo-audio': { setAudioModeAsync, createAudioPlayer: () => player },
    '../store/settingsStore': { useSettingsStore: {
      getState: () => settings, subscribe: fn => { changed = fn; },
    } },
    '../store/multiplayerStore': { useMultiplayerStore: { getState: () => ({}), subscribe() {} } },
  };
  const api = {};
  runInNewContext(outputText, {
    exports: api, require: id => modules[id] ?? {},
    setInterval() {}, setTimeout() {},
  });
  api.initSoundSystem();
  function volume(value) {
    settings.musicVolume = value;
    changed(settings);
  }
  return { setAudioModeAsync, player, volume };
}

it.each([['android', true], ['ios', false]])('uses the intended ringer policy on %s', (os, allowed) => {
  expect(boot(os).setAudioModeAsync).toHaveBeenCalledWith(expect.objectContaining({
    playsInSilentMode: allowed, interruptionMode: 'mixWithOthers', shouldPlayInBackground: false,
  }));
});

it.each([['android', 'ready'], ['ios', 'readyToPlay']])('resumes paused music on %s when the slider moves', (os, ready) => {
  const { player, volume } = boot(os);
  player.status({ playbackState: 'buffering', playing: false });
  volume(0.6);
  expect(player.play).toHaveBeenCalledTimes(1);
  player.status({ playbackState: ready, playing: false });
  volume(0.7);
  expect(player.play).toHaveBeenCalledTimes(2);
  player.playing = true;
  volume(0.8);
  expect(player.play).toHaveBeenCalledTimes(2);
  expect(player.replace).toHaveBeenCalledTimes(1);
});
