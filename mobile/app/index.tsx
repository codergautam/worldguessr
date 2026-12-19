import { View } from 'react-native';
import { Redirect } from 'expo-router';
import * as Linking from 'expo-linking';
import { extractPartyCode } from '../src/hooks/useDeepLinkInvite';
import { useOnboardingStore } from '../src/store/onboardingStore';

export default function Index() {
  const onboardingLoaded = useOnboardingStore((s) => s.loaded);
  const onboardingCompleted = useOnboardingStore((s) => s.completed);

  // Wait for the AsyncStorage round-trip to finish before deciding where to
  // route. Without this, a returning user would see the home screen flash
  // before being yanked into the tutorial; or vice-versa.
  if (!onboardingLoaded) {
    return <View style={{ flex: 1, backgroundColor: '#112b18' }} />;
  }

  // Home owns the lobby transition. A party invite skips only this tutorial visit.
  if (!onboardingCompleted && !extractPartyCode(Linking.getLinkingURL())) {
    return <Redirect href="/onboarding/play" />;
  }

  return <Redirect href="/(tabs)/home" />;
}
