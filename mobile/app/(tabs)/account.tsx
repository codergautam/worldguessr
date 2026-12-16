import { useCallback, useState } from 'react';
import { View, Text, ActivityIndicator, StyleSheet } from 'react-native';
import { Pressable } from '../../src/components/ui/SfxPressable';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors, t } from '../../src/shared';
import { useAuthStore } from '../../src/store/authStore';
import { commonStyles, spacing, fontSizes, borderRadius } from '../../src/styles/theme';
import ProfileView from '../../src/components/account/ProfileView';
import AccountSelectSheet from '../../src/components/auth/AccountSelectSheet';
import { useLoginPrompt } from '../../src/hooks/useGoogleSignIn';

type AccountTabParam = 'profile' | 'history' | 'elo' | 'friends' | 'moderation';
const VALID_ACCOUNT_TABS: AccountTabParam[] = ['profile', 'history', 'elo', 'friends', 'moderation'];

export default function AccountScreen() {
  const router = useRouter();
  const { user, secret, logout, isLoading: authLoading, loadSession } = useAuthStore();
  const [accountSheetVisible, setAccountSheetVisible] = useState(false);
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const initialTab = tab && (VALID_ACCOUNT_TABS as string[]).includes(tab)
    ? (tab as AccountTabParam)
    : undefined;

  // Stable callbacks keep the memoized ProfileView from rebuilding on every
  // route update.
  const handleLogout = useCallback(async () => {
    await logout();
    router.navigate('/(tabs)/home');
  }, [logout, router]);
  const goHome = useCallback(() => router.navigate('/(tabs)/home'), [router]);
  const openUser = useCallback((username: string) => router.push(`/user/${username}`), [router]);
  const setTabParam = useCallback((nextTab: string) => router.setParams({ tab: nextTab }), [router]);

  // Both platforms: the sign-in sheet (email + code, Apple, Google).
  const handleLogin = useLoginPrompt(() => setAccountSheetVisible(true));

  const content = !user ? (
    <SafeAreaView style={commonStyles.container} edges={['top']}>
      <View style={commonStyles.centered}>
        <Pressable
          style={({ pressed }) => [
            styles.loginButton,
            pressed && { opacity: 0.8 },
            authLoading && { opacity: 0.6 },
          ]}
          onPress={handleLogin}
          disabled={authLoading}
        >
          {authLoading ? (
            <ActivityIndicator color={colors.white} />
          ) : (
            <View style={styles.loginButtonContent}>
              <Ionicons name="person-circle" size={20} color={colors.white} />
              <Text style={styles.loginButtonText}>{t('signIn')}</Text>
            </View>
          )}
        </Pressable>
      </View>
    </SafeAreaView>
  ) : (
    <ProfileView
      isOwnProfile
      secret={secret!}
      user={user}
      onLogout={handleLogout}
      onBack={goHome}
      onRefreshUser={loadSession}
      onNavigateToUser={openUser}
      onTabChange={setTabParam}
      initialTab={initialTab}
    />
  );

  return (
    <>
      {content}
      <AccountSelectSheet visible={accountSheetVisible} onClose={() => setAccountSheetVisible(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  loginButton: {
    backgroundColor: colors.primary,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing['3xl'],
    borderRadius: borderRadius.md,
  },
  loginButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  loginButtonText: {
    fontSize: fontSizes.md,
    fontWeight: '600',
    color: colors.white,
  },
});
