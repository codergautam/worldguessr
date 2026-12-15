// Calls FirebaseApp.configure() in AppDelegate's didFinishLaunching.
// @react-native-firebase/app's own plugin anchors on `factory.startReactNative(`,
// which the SDK 58 template moved into SceneDelegate, so it skips the call and
// the native default Firebase app (and with it analytics) is never created.
const { withAppDelegate } = require('expo/config-plugins');

const CALL = 'FirebaseApp.configure()';
const ANCHOR = 'return super.application(application, didFinishLaunchingWithOptions: launchOptions)';

module.exports = function withFirebaseConfigure(config) {
  return withAppDelegate(config, (config) => {
    const { contents, language } = config.modResults;
    if (language !== 'swift' || contents.includes(CALL)) return config;
    if (!contents.includes(ANCHOR)) {
      throw new Error('withFirebaseConfigure: didFinishLaunching return not found in AppDelegate.swift');
    }
    config.modResults.contents = contents.replace(ANCHOR, `${CALL}\n    ${ANCHOR}`);
    return config;
  });
};
