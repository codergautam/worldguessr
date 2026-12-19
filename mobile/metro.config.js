// Learn more https://docs.expo.dev/guides/customizing-metro
const { getDefaultConfig } = require('expo/metro-config');
const fs = require('fs');
const path = require('path');

const projectRoot = __dirname;
// Repo-root /shared holds pure logic shared with the web app. Scope the watch
// to just /shared (not the whole web project) so Metro doesn't crawl the
// Next.js tree or its node_modules.
const sharedRoot = path.resolve(projectRoot, '../shared');
// Web's translation files (public/locales/<lang>/common.json) are the single
// source of truth — mobile reads them directly instead of duplicating strings.
const localesRoot = path.resolve(projectRoot, '../public/locales');
// The quiz data web serves from /modes (shapes.json: the hub's silhouettes).
const modesRoot = path.resolve(projectRoot, '../public/modes');

// /shared/modes re-exports the quiz core (@mapfinder/quiz-kit/core: pure JS, no
// dependencies), which is installed for the web package only. Resolve that one
// entry to its file; the kit's main entry (react-dom, MapLibre) stays out of
// the app and runs in the quiz WebView bundle instead (embed/quizEntry.jsx).
const QUIZ_CORE = '@mapfinder/quiz-kit/core';
const quizKitRoot = fs.realpathSync(path.resolve(projectRoot, '../node_modules/@mapfinder/quiz-kit'));
const quizCoreFile = path.join(quizKitRoot, 'dist/core/index.js');

const config = getDefaultConfig(projectRoot);

config.watchFolders = Array.from(new Set([...(config.watchFolders || []), sharedRoot, localesRoot, modesRoot, quizKitRoot]));
config.resolver.extraNodeModules = {
  ...(config.resolver.extraNodeModules || {}),
  '@shared': sharedRoot,
  '@locales': localesRoot,
  '@modes': modesRoot,
};

const upstreamResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === QUIZ_CORE) return { type: 'sourceFile', filePath: quizCoreFile };
  return (upstreamResolveRequest || context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
