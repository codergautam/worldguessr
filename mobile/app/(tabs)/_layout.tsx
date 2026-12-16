import { Tabs } from 'expo-router';
import { useSettingsStore } from '../../src/store/settingsStore';

export default function TabLayout() {
  // Most tab screens render text via the non-reactive t() helper and stay mounted,
  // so they won't pick up a language switch on their own. Keying the navigator by
  // language remounts the whole tab tree when it changes — which happens while the
  // user is on the settings screen (a root-stack screen above the tabs), so the
  // remount is invisible and they land back on a freshly-translated home.
  const language = useSettingsStore((s) => s.language);
  return (
    <Tabs
      key={language}
      detachInactiveScreens={false}
      screenOptions={{
        headerShown: false,
        tabBarStyle: { display: 'none' },
        // Transparent scenes cross-fade over the root layout's photo and veil
        // (app/_layout.tsx). Every tab paints the same photo, so it holds still
        // and only the content fades. An opaque scene background dipped each
        // switch toward flat green, and 'shift' also slid the photo sideways.
        animation: 'fade',
        transitionSpec: {
          animation: 'timing',
          config: { duration: 200 },
        },
        freezeOnBlur: false,
        sceneStyle: { backgroundColor: 'transparent' },
      }}
    >
      <Tabs.Screen name="home" />
      <Tabs.Screen name="maps" />
      <Tabs.Screen name="leaderboard" />
      <Tabs.Screen name="account" />
    </Tabs>
  );
}
