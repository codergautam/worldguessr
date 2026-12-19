/**
 * Modal listing online friends inside a private-game lobby. Tapping Invite
 * sends `inviteFriend` (matches web `home.js:2323 sendInvite`).
 *
 * Polls getFriends every 5s while open so the list stays fresh.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  Animated,
  Modal,
  View,
  Text,
  StyleSheet,
  Platform,
  Share,
} from 'react-native';
import ReAnimated, {
  FadeIn,
  FadeOut,
  LayoutAnimationConfig,
  LinearTransition,
  ReduceMotion,
  ZoomIn,
  interpolateColor,
  runOnJS,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Pressable } from '../ui/SfxPressable';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useMultiplayerStore } from '../../store/multiplayerStore';
import { colors, t } from '../../shared';
import { spacing, fontSizes, borderRadius } from '../../styles/theme';
import { getPartyLink } from '../../shared/utils/partyLink';
import useSheetTransition from '../../hooks/useSheetTransition';

const POLL_INTERVAL_MS = 5000;
const NO_RM = ReduceMotion.Never;
const INVITE_BG = '#60a5fa';
const SENT_BG = '#22c55e';
// Android crashes in addViewAt when a view with an exiting animation leaves,
// so only iOS fades rows out.
const ROW_EXIT = Platform.OS === 'ios' ? FadeOut.duration(160).reduceMotion(NO_RM) : undefined;

function InviteButton({ sent, disabled, onPress }: { sent: boolean; disabled: boolean; onPress: () => void }) {
  const progress = useSharedValue(sent ? 1 : 0);
  useEffect(() => {
    progress.value = withTiming(sent ? 1 : 0, { duration: 220, reduceMotion: NO_RM });
  }, [sent, progress]);
  const bgStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(progress.value, [0, 1], [INVITE_BG, SENT_BG]),
  }));

  return (
    <Pressable onPress={onPress} disabled={sent || disabled}>
      {({ pressed }) => (
        <ReAnimated.View
          style={[
            styles.inviteBtn,
            bgStyle,
            disabled && !sent && { opacity: 0.5 },
            pressed && { opacity: 0.85 },
          ]}
        >
          {sent ? (
            <ReAnimated.View key="sent" entering={ZoomIn.springify().damping(14).stiffness(260).reduceMotion(NO_RM)}>
              <Ionicons name="checkmark" size={16} color="#0b1410" />
            </ReAnimated.View>
          ) : (
            <ReAnimated.View key="invite" style={styles.inviteLabel} entering={FadeIn.duration(160).reduceMotion(NO_RM)}>
              <Ionicons name="paper-plane" size={14} color="#0b1410" />
              <Text style={styles.inviteText}>{t('invite')}</Text>
            </ReAnimated.View>
          )}
        </ReAnimated.View>
      )}
    </Pressable>
  );
}

interface InviteFriendsModalProps {
  visible: boolean;
  onClose: () => void;
}

export default function InviteFriendsModal({ visible, onClose }: InviteFriendsModalProps) {
  const friends = useMultiplayerStore((s) => s.friends);
  const requestFriends = useMultiplayerStore((s) => s.requestFriends);
  const inviteFriendToGame = useMultiplayerStore((s) => s.inviteFriendToGame);
  const gameCode = useMultiplayerStore((s) => s.gameData?.code);
  const partyPlayers = useMultiplayerStore((s) => s.gameData?.players);
  const invitedFriends = useMultiplayerStore((s) => s.invitedFriends);

  // Ticks every second so the 5s "recently invited" window re-evaluates without
  // needing to mutate any state on invite.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!visible) return;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [visible]);

  // accountIds of players currently in the party — keeps the check on for
  // friends who accepted the invite.
  const partyAccountIds = useMemo(
    () => new Set((partyPlayers ?? []).map((p) => p.accountId).filter(Boolean)),
    [partyPlayers],
  );

  // Full party = nobody left to invite (middle layer of the 3-layer guard:
  // lobby button disables, this modal blocks, server backstops with a
  // gameIsFull toast — web partyLobby.js/friendsModal parity). Only 2v2
  // staging lobbies (and small-capped games) ever fill; open parties'
  // maxPlayers is effectively unbounded.
  const maxPlayers = useMultiplayerStore((s) => s.gameData?.maxPlayers);
  const is2v2Lobby = useMultiplayerStore((s) => !!s.gameData?.is2v2Lobby);
  const partyFull =
    (partyPlayers?.length ?? 0) >= (maxPlayers ?? (is2v2Lobby ? 2 : Infinity));

  // The check shows if the friend is in the party (accepted) OR we invited them
  // within the last 5s. Derived from durable store state, so it survives the
  // modal closing/reopening.
  const isInvited = (friendId: string) =>
    partyAccountIds.has(friendId) ||
    (invitedFriends[friendId] != null && now - invitedFriends[friendId] < 5000);

  const handleInvite = (friend: { id: string; socketId?: string | null }) => {
    if (!friend.socketId || partyFull) return;
    inviteFriendToGame(friend.socketId, friend.id);
    setNow(Date.now());
  };

  const handleShareCode = async () => {
    if (!gameCode) return;
    try {
      await Share.share({
        message: t('shareJoinPartyMessage', { link: getPartyLink(gameCode) }),
        title: t('sharePartyInviteTitle'),
      });
    } catch {
      // User cancelled the share sheet — no-op.
    }
  };

  useEffect(() => {
    if (!visible) return;
    requestFriends();
    const interval = setInterval(requestFriends, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [visible, requestFriends]);

  const onlineFriends = useMemo(
    () => friends.filter((f) => f.online && f.socketId),
    [friends],
  );

  const { mounted, backdropOpacity, sheetTranslateY, onSheetLayout } = useSheetTransition(visible);

  // Drag down anywhere on the sheet to close it (AccountSelectSheet's recipe).
  // Once the list is scrolled, a drag that starts on it scrolls instead.
  const dragY = useSharedValue(0);
  const scrollY = useSharedValue(0);
  const listTop = useSharedValue(0);
  useEffect(() => {
    if (!visible) return;
    dragY.value = 0;
    scrollY.value = 0;
  }, [visible, dragY, scrollY]);
  const onListScroll = useAnimatedScrollHandler((event) => {
    scrollY.value = event.contentOffset.y;
  });
  const listGesture = Gesture.Native();
  const dragGesture = Gesture.Pan()
    .enabled(visible)
    .blocksExternalGesture(listGesture)
    .activeOffsetY(8)
    .failOffsetY(-8)
    .failOffsetX([-16, 16])
    .onTouchesDown((event, manager) => {
      if (scrollY.value > 1 && event.allTouches[0].y > listTop.value) manager.fail();
    })
    .onUpdate((event) => {
      dragY.value = Math.max(0, event.translationY);
    })
    .onEnd((event, success) => {
      if (success && (event.translationY > 56 || (event.translationY > 20 && event.velocityY > 500))) {
        runOnJS(onClose)();
      } else {
        dragY.value = withSpring(0, { damping: 32, stiffness: 260, reduceMotion: NO_RM });
      }
    });
  const dragStyle = useAnimatedStyle(() => ({ transform: [{ translateY: dragY.value }] }));

  return (
    <Modal
      visible={mounted}
      animationType="none"
      transparent
      onRequestClose={onClose}
      // iOS: a native <Modal> defaults to portrait-only and rotates the whole UI
      // to portrait when opened in landscape. Allow both so the lobby's orientation
      // is preserved when invites slide up.
      supportedOrientations={['portrait', 'landscape']}
    >
      <GestureHandlerRootView style={styles.root}>
        <Animated.View style={[styles.backdrop, { opacity: backdropOpacity }]}>
          <Pressable sfx="none" style={StyleSheet.absoluteFill} onPress={onClose} />
        </Animated.View>
        <Animated.View
          onLayout={onSheetLayout}
          style={[styles.sheetSlot, { transform: [{ translateY: sheetTranslateY }] }]}
        >
        <GestureDetector gesture={dragGesture}>
        <ReAnimated.View style={[styles.dragLayer, dragStyle]}>
        <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={styles.title}>{t('inviteFriends')}</Text>
            <Pressable onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={24} color="rgba(255,255,255,0.7)" />
            </Pressable>
          </View>
          <Text style={styles.sub}>
            {onlineFriends.length === 1
              ? t('friendOnlineCount', { cnt: onlineFriends.length })
              : t('friendsOnlineCount', { cnt: onlineFriends.length })}
          </Text>

          <Pressable
            onPress={handleShareCode}
            style={({ pressed }) => [styles.shareBtn, pressed && { opacity: 0.85 }]}
          >
            <Ionicons name="share-outline" size={18} color={colors.white} />
            <Text style={styles.shareBtnText}>{t('shareInviteLink')}</Text>
          </Pressable>

          <GestureDetector gesture={listGesture}>
          <ReAnimated.ScrollView
            style={styles.list}
            contentContainerStyle={{ paddingBottom: spacing.lg }}
            bounces={false}
            onScroll={onListScroll}
            scrollEventThrottle={16}
            onLayout={(e) => { listTop.value = e.nativeEvent.layout.y; }}
          >
            {/* Rows already there when the sheet opens ride in with it;
                only later changes (a friend coming online, an invite
                landing) animate. */}
            <LayoutAnimationConfig skipEntering>
            {onlineFriends.length === 0 ? (
              <ReAnimated.View key="empty" style={styles.empty} entering={FadeIn.duration(200).reduceMotion(NO_RM)}>
                <Ionicons name="people-outline" size={36} color="rgba(255,255,255,0.3)" />
                <Text style={styles.emptyText}>{t('noOnlineFriends')}</Text>
                <Text style={styles.emptyHint}>{t('shareGameCodeHint')}</Text>
              </ReAnimated.View>
            ) : (
              onlineFriends.map((friend) => (
                <ReAnimated.View
                  key={friend.id}
                  style={styles.row}
                  entering={FadeIn.duration(200).reduceMotion(NO_RM)}
                  exiting={ROW_EXIT}
                  layout={LinearTransition.duration(200).reduceMotion(NO_RM)}
                >
                  <View style={styles.statusDot} />
                  <Text style={styles.name} numberOfLines={1}>
                    {friend.name}
                  </Text>
                  <InviteButton
                    sent={isInvited(friend.id)}
                    disabled={partyFull}
                    onPress={() => handleInvite(friend)}
                  />
                </ReAnimated.View>
              ))
            )}
            </LayoutAnimationConfig>
          </ReAnimated.ScrollView>
          </GestureDetector>
        </SafeAreaView>
        </ReAnimated.View>
        </GestureDetector>
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  sheetSlot: {
    maxHeight: '70%',
  },
  dragLayer: {
    flexShrink: 1,
  },
  sheet: {
    flexShrink: 1,
    backgroundColor: '#0c1a14',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: -4 },
        shadowOpacity: 0.4,
        shadowRadius: 12,
      },
      android: { elevation: 16 },
    }),
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.2)',
    marginBottom: spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    color: colors.white,
    fontSize: fontSizes.lg,
    fontFamily: 'Lexend-Bold',
  },
  sub: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: fontSizes.xs,
    fontFamily: 'Lexend',
    marginTop: 2,
    marginBottom: spacing.md,
  },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: borderRadius.md,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
    marginBottom: spacing.md,
  },
  shareBtnText: {
    color: colors.white,
    fontFamily: 'Lexend-SemiBold',
    fontSize: fontSizes.sm,
  },
  list: { flexGrow: 0 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.08)',
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#22c55e',
  },
  name: {
    flex: 1,
    color: colors.white,
    fontFamily: 'Lexend-SemiBold',
    fontSize: fontSizes.sm,
  },
  inviteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: borderRadius.sm,
    // Lock the width so swapping to the check state doesn't resize the button.
    minWidth: 88,
  },
  inviteLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  inviteText: {
    color: '#0b1410',
    fontFamily: 'Lexend-Bold',
    fontSize: 12,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  empty: {
    paddingVertical: 30,
    alignItems: 'center',
    gap: 8,
  },
  emptyText: {
    color: 'rgba(255,255,255,0.6)',
    fontFamily: 'Lexend-SemiBold',
    fontSize: fontSizes.sm,
  },
  emptyHint: {
    color: 'rgba(255,255,255,0.4)',
    fontFamily: 'Lexend',
    fontSize: fontSizes.xs,
    textAlign: 'center',
    maxWidth: 280,
  },
});
