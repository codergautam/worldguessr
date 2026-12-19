import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../public/locales/en/common.json';

const { platform, share, send, moduleFor, write, stale, recent } = vi.hoisted(() => ({
  platform: { OS: 'ios' }, share: vi.fn(), send: vi.fn(), moduleFor: vi.fn(), write: vi.fn(),
  stale: vi.fn(), recent: vi.fn(),
}));
vi.mock('../mobile/node_modules/react-native/index.js', () => ({ Platform: platform, Share: { share } }));
vi.mock('../mobile/src/shared/locale', () => ({ t: key => en[key] }));
vi.mock('../mobile/node_modules/expo/build/Expo.js', () => ({ requireOptionalNativeModule: moduleFor }));
vi.mock('../mobile/node_modules/expo-file-system/build/index.js', () => ({
  Paths: { cache: 'cache' },
  Directory: class Directory {
    constructor(parent, name) {
      this.name = name;
      this.path = parent?.path ? parent.path + '/' + name : name;
    }
    create() {}
    list() {
      // A day-old share folder, a recent one, and a file left by an older app version.
      const old = new Directory(this, String(Date.now() - 86400001));
      const fresh = new Directory(this, String(Date.now()));
      old.delete = stale;
      fresh.delete = recent;
      return [old, fresh, { modificationTime: Date.now() - 86400001, delete: stale }];
    }
  },
  File: class {
    constructor(dir, name) {
      this.uri = 'file:///' + dir.path + '/' + name;
      this.contentUri = 'content://provider/' + dir.path + '/' + name;
      this.write = write;
    }
  },
}));
const { shareQuizResult } = await import('../mobile/src/services/quizShare.ts');
const message = 'WorldGuessr\n0:25.5\nhttps://www.worldguessr.com/quizzes/countries';
const title = '0:25.5 - World Map Quiz';
const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const image = 'data:image/png;base64,' + data;

describe('native quiz sharing', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    platform.OS = 'ios';
    moduleFor.mockReturnValue({ share: send });
  });

  it('uses the challenge question as the iOS preview title and sends the full image and message', async () => {
    await shareQuizResult(message, image, title);
    expect(moduleFor).toHaveBeenCalledWith('QuizShare');
    expect(send).toHaveBeenCalledExactlyOnceWith(data, message, 'Can you beat my score?');
    expect(write).not.toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();
  });

  it('keeps file sharing on older iOS builds without the preview module', async () => {
    moduleFor.mockReturnValueOnce(null);
    share.mockResolvedValueOnce({ action: 'dismissedAction' });
    await shareQuizResult(message, image);
    expect(write).toHaveBeenCalledWith(data, { encoding: 'base64' });
    expect(stale).toHaveBeenCalledTimes(2);
    expect(recent).not.toHaveBeenCalled();
    expect(share).toHaveBeenCalledExactlyOnceWith({ message, url: expect.stringMatching(/^file:.*\/quiz-shares\/\d+\/WorldGuessr\.png$/) });
  });

  it('keeps the challenge link usable if the native image cannot be shared', async () => {
    send.mockRejectedValueOnce(new Error('invalid image'));
    await shareQuizResult(message, image);
    expect(share).toHaveBeenCalledExactlyOnceWith({ message });
  });

  it('shares an Android content URI and caption together', async () => {
    platform.OS = 'android';
    await shareQuizResult(message, image, title);
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^content:.*\/WorldGuessr\.png$/), message, title);
    expect(share).not.toHaveBeenCalled();
  });

  it.each([undefined, 'file:///private', 'data:image/png;base64,bad', image + 'a'.repeat(5000000)])('falls back without opening arbitrary URLs or writing invalid images (%#)', async value => {
    await shareQuizResult(message, value);
    expect(write).not.toHaveBeenCalled();
    expect(share).toHaveBeenCalledExactlyOnceWith({ message });
  });

  it('keeps text sharing on Android builds without the module and on file errors', async () => {
    platform.OS = 'android';
    moduleFor.mockReturnValueOnce(null);
    await shareQuizResult(message, image);
    expect(write).not.toHaveBeenCalled();
    write.mockRejectedValueOnce(new Error('disk full'));
    await shareQuizResult(message, image);
    expect(send).not.toHaveBeenCalled();
    expect(share.mock.calls).toEqual([[{ message }], [{ message }]]);
  });
});
