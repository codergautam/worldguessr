/**
 * Join a private game by entering a 6-digit code.
 *
 * Thin entry screen: it only collects the code and calls joinPrivateGame. It
 * does NOT render a lobby or navigate to the game — home.tsx pushes the unified
 * /game/multiplayer screen (which renders the lobby) as soon as `inGame` flips.
 *
 * Its X goes to the TAB ROOT, not one level back: this screen is reached from
 * home AND from the 2v2 staging lobby's "Have a game code?" link, and in the
 * latter case the lobby's spent create shell still sits underneath (home.tsx
 * auto-nav explains why that shell is neither replaced nor pruned). A plain
 * back() popped onto that dead, forever-shimmering skeleton.
 */

import { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  ActivityIndicator,
  Animated,
  Easing,
  KeyboardAvoidingView,
  ScrollView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import type { TextInputInstance } from 'react-native';
import SiteBackground from '../../src/components/SiteBackground';
import { Pressable } from '../../src/components/ui/SfxPressable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { colors, t } from '../../src/shared';
import { haptics } from '../../src/services/haptics';
import { wsService } from '../../src/services/websocket';
import { spacing, fontSizes, borderRadius } from '../../src/styles/theme';
import { useAuthStore } from '../../src/store/authStore';
import { useMultiplayerStore } from '../../src/store/multiplayerStore';
import { dismissAllSafe } from '../../src/utils/navigation';

export default function PartyJoinScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const ownJoin = useRef<string | null>(null);
  useEffect(() => {
    const unsubscribe = navigation.addListener('removed', () => {
      if (ownJoin.current) useMultiplayerStore.getState().cancelPartyJoin(ownJoin.current);
    });
    // Effect cleanup runs before `removed` fires, so unsubscribe a microtask later.
    return () => queueMicrotask(unsubscribe);
  }, [navigation]);
  const { fromQuiz } = useLocalSearchParams<{ fromQuiz?: string }>();
  // Landscape is height-bound: the auto-focused number pad covers most of a short
  // viewport, so the content is made scrollable and the input/button are compacted.
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isLandscape = width > height;
  const inputRef = useRef<TextInputInstance>(null);
  const [code, setCode] = useState('');
  const verified = useMultiplayerStore((s) => s.verified);
  const connecting = useMultiplayerStore((s) => s.connecting);
  const joined = useMultiplayerStore((s) => s.inGame);
  const joining = useMultiplayerStore((s) => !!s.partyJoin || s.inGame);
  const joinDisabled = connecting || (verified && (code.length !== 6 || joining));

  const joinPrivateGame = useMultiplayerStore((s) => s.joinPrivateGame);
  const joinError = useMultiplayerStore((s) => s.joinError);

  // The join route stays underneath the lobby. Keep the spinner through the
  // server reply and fade the controls over the shared photo during the push.
  const formOpacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!joined) {
      formOpacity.setValue(1);
      return;
    }
    inputRef.current?.blur();
    const fade = Animated.timing(formOpacity, {
      toValue: 0, duration: 160, easing: Easing.out(Easing.quad), useNativeDriver: true,
    });
    fade.start();
    return () => fade.stop();
  }, [joined, formOpacity]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (navigation.isFocused() && !useMultiplayerStore.getState().inGame) inputRef.current?.focus();
    }, 300);
    return () => clearTimeout(timer);
  }, [navigation]);

  // Clear error when code changes
  useEffect(() => {
    if (joinError) {
      useMultiplayerStore.setState({ joinError: null });
    }
  }, [code]);

  const handleJoin = () => {
    const { verified, connecting } = useMultiplayerStore.getState();
    if (connecting) return;
    if (!verified) {
      useMultiplayerStore.setState({ connecting: true });
      void wsService.connect(useAuthStore.getState().secret, true);
      return;
    }
    if (code.length !== 6) return;
    haptics.medium(); // committing to join a party
    if (joinPrivateGame(code)) ownJoin.current = useMultiplayerStore.getState().partyJoin?.requestId ?? null;
    else useMultiplayerStore.setState({ joinError: t('errorOccurredTryAgain') });
  };

  const status = verified ? joinError : connecting ? null : t('multiplayerNotConnected');

  const close = () => {
    if (fromQuiz === '1' && router.canGoBack()) router.back();
    else dismissAllSafe();
  };

  return (
    <View style={styles.container}>
      <SiteBackground style={StyleSheet.absoluteFill}/>
      <View style={styles.darkOverlay} />
      <LinearGradient
        colors={[
          'rgba(20, 65, 25, 0.85)',
          'rgba(20, 65, 25, 0.6)',
          'rgba(0, 0, 0, 0.7)',
        ]}
        style={StyleSheet.absoluteFill}
      />
      <Animated.View
        pointerEvents={joined ? 'none' : 'auto'}
        style={[styles.flex, {
          opacity: formOpacity, paddingTop: insets.top, paddingBottom: insets.bottom,
          paddingLeft: insets.left, paddingRight: insets.right,
        }]}
      >
        <View style={styles.header}>
          <Pressable onPress={close} style={styles.backBtn}>
            <Ionicons name="close" size={24} color={colors.white} />
          </Pressable>
          <Text style={styles.headerTitle}>{t('joinGame')}</Text>
          <View style={{ width: 40 }} />
        </View>

        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.codeLabel}>{t('gameCode')}</Text>

            <TextInput
              ref={inputRef}
              style={[styles.codeInput, isLandscape && styles.codeInputLandscape]}
              value={code}
              // a pasted invite link gives its code; anything else, its digits
              onChangeText={(text) => setCode((/party=(\d{6})/.exec(text)?.[1] ?? text.replace(/\D/g, '')).slice(0, 6))}
              keyboardType="number-pad"
              placeholder="000000"
              placeholderTextColor="rgba(255, 255, 255, 0.2)"
              autoFocus
            />

            {status && <Text style={styles.errorText} accessibilityLiveRegion="polite">{status}</Text>}

            <Pressable
              style={({ pressed }) => [
                styles.joinBtn,
                isLandscape && styles.joinBtnLandscape,
                joinDisabled && styles.joinBtnDisabled,
                pressed && { opacity: 0.85 },
              ]}
              onPress={handleJoin}
              disabled={joinDisabled}
            >
              <Text style={[styles.joinBtnText, verified && joining && styles.hiddenLabel]}>
                {t(connecting ? 'connecting' : verified ? 'join' : 'retry')}
              </Text>
              {verified && joining && <ActivityIndicator style={StyleSheet.absoluteFill} color={colors.white} />}
            </Pressable>
          </ScrollView>
        </KeyboardAvoidingView>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  darkOverlay: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0, 0, 0, 0.6)' },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  backBtn: { width: 40, height: 40, justifyContent: 'center', alignItems: 'center' },
  headerTitle: { color: colors.white, fontSize: fontSizes.lg, fontFamily: 'Lexend-Bold' },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
  },
  codeLabel: {
    color: 'rgba(255, 255, 255, 0.5)',
    fontSize: fontSizes.xs,
    fontFamily: 'Lexend-SemiBold',
    letterSpacing: 2,
    marginBottom: spacing.md,
    textAlign: 'center',
  },
  codeInput: {
    color: colors.white,
    fontSize: 36,
    fontFamily: 'Lexend-Bold',
    letterSpacing: 8,
    textAlign: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 16,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.xl,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    width: '100%',
    maxWidth: 300,
  },
  codeInputLandscape: { paddingVertical: spacing.md },
  errorText: {
    color: colors.error,
    fontSize: fontSizes.sm,
    fontFamily: 'Lexend',
    marginTop: spacing.md,
    textAlign: 'center',
  },
  joinBtn: {
    marginTop: spacing.xl,
    backgroundColor: colors.primary,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing['3xl'],
    borderRadius: borderRadius.lg,
    minWidth: 160,
    alignItems: 'center',
  },
  joinBtnLandscape: { marginTop: spacing.lg },
  joinBtnDisabled: { opacity: 0.5 },
  hiddenLabel: { opacity: 0 },
  joinBtnText: { color: colors.white, fontSize: fontSizes.md, fontFamily: 'Lexend-Bold' },
});
