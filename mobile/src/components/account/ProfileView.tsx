import { memo, useState, useEffect, useCallback, useRef } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import StampMark, { stampMarkStyle } from '../shop/StampMark';
import { useAuthStore } from '../../store/authStore';
import { pendingStatsSave } from '../../services/statsSave';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  useWindowDimensions,
  Share,
  Platform,
  type GestureResponderHandlers,
} from 'react-native';
import type { ScrollViewInstance } from 'react-native';
import SiteBackground from '../SiteBackground';
import { Pressable } from '../ui/SfxPressable';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api } from '../../services/api';
import { t, STARTING_ELO, formatCompact } from '../../shared';
import { ProgressionEntry } from './shared';
import PlayerName from '../PlayerName';
import ProfileTab from './ProfileTab';
import { DashboardHeight, DashboardOpacity } from './ProfileDashboard';
import EloTab from './EloTab';
import GameHistoryTab from './GameHistoryTab';
import FriendsTab from './FriendsTab';
import ModerationTab from './ModerationTab';
import CountrySelectorModal from './CountrySelectorModal';
import { siteAccentFor } from '../../services/siteBackground';
import { useSiteAccent } from '../../store/siteBackgroundStore';

type TabKey = 'profile' | 'history' | 'elo' | 'friends' | 'moderation';

// NO MIGRATION MARKER LIVES HERE ANY MORE.
//
// This file used to render a Season1MilestoneNote card under the chart, mirroring
// the dashed gold rule the web chart drew in-canvas. Both existed for one reason:
// the migration granted up to ~2.35M XP as a single UserStats row, so totalXp
// leapt in one step and the chart had to explain itself.
//
// That XP grant was cut before it shipped, so there is no step left to explain.
// Ratings never needed one either: api/userProgression.js converts pre-migration
// points onto the v2 scale server-side, so the elo curve has no seam at all.

interface Tab {
  key: TabKey;
  // Store the locale KEY (not a resolved string) so we can call t() at render
  // time — t() reads the language table set after module load, so resolving here
  // at module scope would capture English permanently.
  labelKey: string;
  icon: string;
}

const OWN_TABS: Tab[] = [
  { key: 'profile', labelKey: 'profile', icon: '👤' },
  { key: 'history', labelKey: 'history', icon: '📜' },
  { key: 'elo', labelKey: 'elo', icon: '🏆' },
  { key: 'friends', labelKey: 'friendsText', icon: '👥' },
  { key: 'moderation', labelKey: 'moderation', icon: '⚖️' },
];

const PUBLIC_TABS: Tab[] = [
  { key: 'profile', labelKey: 'profile', icon: '👤' },
  { key: 'elo', labelKey: 'elo', icon: '🏆' },
];

const tabFade = { duration: 240, easing: Easing.inOut(Easing.quad), reduceMotion: ReduceMotion.Never };

function TabHighlight({ active, color }: { active: boolean; color: string }) {
  const style = useAnimatedStyle(() => ({ opacity: withTiming(active ? 1 : 0, tabFade) }));
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 14, backgroundColor: color }, style]} />;
}

// Keep visited dashboards measured. Other tabs fetch or poll while mounted,
// so release those once their outgoing frame has faded.
function TabPanel({ tab, active, children }: { tab: TabKey; active: boolean; children: React.ReactNode }) {
  const [mounted, setMounted] = useState(active);
  const opacity = useSharedValue(active ? 1 : 0);
  const dashboard = tab === 'profile' || tab === 'elo';
  const style = useAnimatedStyle(() => ({
    opacity: dashboard ? 1 - (1 - opacity.value) ** 2 : opacity.value,
  }));
  useEffect(() => {
    if (active) setMounted(true);
    opacity.value = withTiming(active ? 1 : 0, tabFade, finished => {
      if (finished && !active && !dashboard) scheduleOnRN(setMounted, false);
    });
  }, [active, dashboard, opacity]);

  if (!active && !mounted) return null;
  return (
    <Animated.View style={[!active && styles.outgoingTab, style]}
      pointerEvents={active ? 'auto' : 'none'} accessibilityElementsHidden={!active}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}>
      <DashboardOpacity.Provider value={opacity}>{children}</DashboardOpacity.Provider>
    </Animated.View>
  );
}

interface ProfileData {
  username: string;
  elo: number;
  totalXp: number;
  gamesPlayed?: number;
  gamesLen?: number;
  createdAt?: string;
  profileViews?: number;
  countryCode?: string;
  rank?: number;
  canChangeUsername?: boolean;
  daysUntilNameChange?: number;
  recentChange?: boolean;
  pendingNameChange?: boolean;
  pendingNameChangePublicNote?: string;
  duelStats?: {
    wins: number;
    losses: number;
    ties: number;
    winRate: number;
  };
  /**
   * Equipped cosmetics, as api/publicProfile.js and api/publicAccount.js both
   * return them. Only the two WORN cosmetics are public — `nameGlow` for the
   * username and `background` for this screen's photograph and colours. Nothing
   * else about an inventory leaves the server on this route.
   */
  cosmetics?: { equipped?: { nameGlow?: string | null; background?: string | null } };
  /**
   * Season 0 record, feeding the OG badge in <ProfileTab> (see the prop docs
   * there). Both fetch paths carry them: the public one passes the payload
   * straight through, the own-profile one maps them by hand.
   */
  seasonPeakElo?: number | null;
  seasonPeakLeague?: string | null;
  season0Elo?: number | null;
  season0Rank?: number | null;
  ogAccount?: boolean;
}

interface EloData {
  elo: number;
  rank: number;
  /**
   * Whole league object from api/eloRank.js. Declared here so it SURVIVES the
   * hop into <EloTab>, which prefers it over the local cutoff table — the
   * server already knows the tier for this rating, and trusting it means a
   * seasonal re-anchor needs no store release.
   */
  league?: { name?: string; min?: number; max?: number; emoji?: string; color?: string; light?: string };
  duels_wins: number;
  playTimeSeconds?: number | null;
  winStreak?: { current: number; best: number } | null;
  winStreak2v2?: { current: number; best: number } | null;
  duels_losses: number;
  duels_tied: number;
  win_rate: number;
}

interface ProfileViewProps {
  isOwnProfile: boolean;
  secret?: string;
  user?: {
    accountId?: string;
    username: string;
    elo?: number;
    totalXp?: number;
    totalGamesPlayed?: number;
    stamps?: number;
    stampsEnabled?: boolean;
    countryCode?: string;
    staff?: boolean;
    banned?: boolean;
    banType?: string;
    banExpiresAt?: string;
    banPublicNote?: string;
    pendingNameChange?: boolean;
    pendingNameChangePublicNote?: string;
    canChangeUsername?: boolean;
    daysUntilNameChange?: number;
    recentChange?: boolean;
    pendingDeletion?: boolean;
    scheduledDeletionAt?: string;
  };
  onLogout?: () => void;
  onRefreshUser?: () => void | Promise<void>;
  // Public profile
  username?: string;
  // Navigation
  onBack?: () => void;
  onNavigateToUser?: (username: string) => void;
  /** Keeps the account route's tab parameter aligned with direct tab presses. */
  onTabChange?: (tab: TabKey) => void;
  /** Optional initial tab to preselect (e.g. via a route param). Falls back to 'profile'. */
  initialTab?: TabKey;
  /** A host bottom sheet's drag-to-dismiss responder (ProfileSheet). Spread on
   *  the sticky header: the one strip that never scrolls, so a drag there
   *  cannot fight the tab content. */
  sheetDragHandlers?: GestureResponderHandlers;
}

// Memoized: the account tab re-renders on every route update (a tap on the
// home card re-sends its tab param), and the profile must not rebuild before
// the tab fade can start.
export default memo(function ProfileView({
  isOwnProfile,
  secret,
  user,
  onLogout,
  onRefreshUser,
  username: publicUsername,
  onBack,
  onNavigateToUser,
  onTabChange,
  initialTab,
  sheetDragHandlers,
}: ProfileViewProps) {
  const router = useRouter();
  const resolvedUsername = isOwnProfile ? user?.username : publicUsername;
  const accountId = isOwnProfile ? user?.accountId : undefined;
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const short = windowHeight <= 540;
  const compactTabs = isOwnProfile && windowWidth < (short ? 630 : 680);
  const tabs = isOwnProfile ? OWN_TABS : PUBLIC_TABS;

  // Honor an `initialTab` request only if it's actually offered by the current tab set.
  const safeInitialTab: TabKey = initialTab && tabs.some((tab) => tab.key === initialTab)
    ? initialTab
    : 'profile';
  const [activeTab, setActiveTab] = useState<TabKey>(safeInitialTab);

  // Account stays mounted behind Home. Synchronize a new route request during
  // render so React retries before commit; an effect would paint the retained
  // tab once and visibly switch sections during the native tab transition.
  const [appliedInitialTab, setAppliedInitialTab] = useState<TabKey | undefined>(initialTab);
  if (initialTab !== appliedInitialTab) {
    setAppliedInitialTab(initialTab);
    setActiveTab(safeInitialTab);
  }
  const [profileData, setProfileData] = useState<ProfileData | null>(null);
  const [eloData, setEloData] = useState<EloData | null>(null);
  const [progression, setProgression] = useState<ProgressionEntry[]>([]);
  const [progression2v2, setProgression2v2] = useState<ProgressionEntry[]>([]);
  const [ratingScaleV2, setRatingScaleV2] = useState(false);
  const [progressionLoading, setProgressionLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [countryModalVisible, setCountryModalVisible] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  // THIS SCREEN BELONGS TO WHOEVER IT IS ABOUT.
  //
  // One component serves two people: your own profile (isOwnProfile) and a
  // stranger's. The photograph and the colours have to follow the SUBJECT, not
  // the reader — showing off a player against the reader's purchase is the one
  // place that gets it exactly backwards, and on a public profile the reader's
  // own sku is simply the wrong answer.
  //
  // useSiteAccent() is still called unconditionally (it is a hook), and its
  // result is only USED on your own profile; a public one resolves the subject's
  // sku through the same plain function the hook wraps. Null anywhere along the
  // way — still loading, nothing equipped, a sku this build does not know — lands
  // on the stock green, which is what this screen has always rendered.
  const ownAccent = useSiteAccent();
  const subjectSku = profileData?.cosmetics?.equipped?.background ?? null;
  const accent = isOwnProfile ? ownAccent : siteAccentFor(subjectSku);

  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const [bodyHeight, setBodyHeight] = useState(0);

  // Live totals from the auth store. For the OWN profile these are kept current
  // by optimistic game-end updates (singleplayer/daily/duel), so the XP and
  // games-played stats update instantly without an app reload — instead of being
  // frozen at whatever the one-time publicAccount fetch returned. The server's
  // publicAccount is cached ~20s, so the store (optimistic) is often fresher.
  const liveTotalXp = useAuthStore((s) => s.user?.totalXp);
  const liveGamesPlayed = useAuthStore((s) => s.user?.totalGamesPlayed);
  const refreshAccount = useAuthStore((s) => s.refreshAccount);

  const setScrollEnabled = useCallback((enabled: boolean) => {
    scrollViewRef.current?.setNativeProps({ scrollEnabled: enabled });
  }, []);

  const fetchProfile = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      if (isOwnProfile && accountId) {
        // Own profile: use publicAccount (by ID, not username) like web does
        const [account, elo] = await Promise.allSettled([
          api.publicAccount(accountId),
          resolvedUsername ? api.eloRank(resolvedUsername) : Promise.reject('no username'),
        ]);

        if (account.status === 'rejected') {
          setError(t('failedToLoadProfile'));
          setLoading(false);
          return;
        }

        const accountVal = account.value;
        setProfileData({
          username: accountVal.username,
          elo: user?.elo ?? STARTING_ELO,
          totalXp: accountVal.totalXp,
          gamesLen: accountVal.gamesLen,
          createdAt: accountVal.createdAt,
          countryCode: accountVal.countryCode ?? user?.countryCode,
          canChangeUsername: accountVal.canChangeUsername,
          daysUntilNameChange: accountVal.daysUntilNameChange,
          recentChange: accountVal.recentChange,
          pendingNameChange: user?.pendingNameChange,
          pendingNameChangePublicNote: user?.pendingNameChangePublicNote,
          // Season 0 record. This mapping is hand-written field by field, so a
          // field the API adds is invisible here until it is listed — which is
          // exactly how a veteran ended up being the one person who could not
          // see their own OG badge. api/publicAccount.js carries all four.
          seasonPeakElo: accountVal.seasonPeakElo,
          seasonPeakLeague: accountVal.seasonPeakLeague,
          season0Elo: accountVal.season0Elo,
          season0Rank: accountVal.season0Rank,
          ogAccount: accountVal.ogAccount,
        });

        if (elo.status === 'fulfilled') {
          setEloData(elo.value);
        } else {
          setEloData({
            elo: user?.elo || STARTING_ELO,
            rank: 0,
            duels_wins: 0,
            duels_losses: 0,
            duels_tied: 0,
            win_rate: 0,
          });
        }
      } else {
        // Public profile: use publicProfile (by username)
        if (!resolvedUsername) return;

        const [profile, elo] = await Promise.allSettled([
          api.publicProfile(resolvedUsername),
          api.eloRank(resolvedUsername),
        ]);

        if (profile.status === 'rejected') {
          setError(t('friendReqNotFound'));
          setLoading(false);
          return;
        }

        const profileVal = profile.value;
        setProfileData(profileVal);

        if (elo.status === 'fulfilled') {
          setEloData(elo.value);
        } else {
          setEloData({
            elo: profileVal.elo || STARTING_ELO,
            rank: profileVal.rank || 0,
            duels_wins: profileVal.duelStats?.wins || 0,
            duels_losses: profileVal.duelStats?.losses || 0,
            duels_tied: profileVal.duelStats?.ties || 0,
            win_rate: profileVal.duelStats?.winRate || 0,
          });
        }
      }
    } catch (e) {
      setError(t('failedToLoadProfile'));
    } finally {
      setLoading(false);
    }
  }, [accountId, resolvedUsername, isOwnProfile, user]);

  useEffect(() => {
    fetchProfile();
  }, [fetchProfile]);

  // Reconcile authoritative totals from the server whenever the profile regains
  // focus (e.g. returning to the Account tab after finishing a game). The tab
  // stays mounted across navigation, so without this the one-time mount fetch
  // would never refresh. refreshAccount() never regresses an optimistic value.
  useFocusEffect(
    useCallback(() => {
      if (isOwnProfile) refreshAccount();
    }, [isOwnProfile, refreshAccount]),
  );

  // Fetch progression data on mount and on every focus, like the totals above,
  // so a game just played is on the graphs. The mount load matters for the
  // account tab, which home preloads unfocused: its first open must find the
  // graph ready. A focus within 15s of the last request is skipped unless a
  // game is still saving, and a failed request never counts as fresh. A
  // refetch of the same profile swaps in place; only a different profile shows
  // the spinner.
  const progressionKey = useRef<string | null>(null);
  const progressionRequest = useRef({ id: 0, key: '', at: 0, ok: false });
  const loadProgression = useCallback((skipIfFresh: boolean) => {
    const identifier = isOwnProfile && accountId
      ? { userId: accountId }
      : resolvedUsername
        ? { username: resolvedUsername }
        : null;
    if (!identifier) return;
    const key = JSON.stringify(identifier);
    // A game whose save is still being written shows the spinner, never the
    // graph without it.
    const save = pendingStatsSave();
    const last = progressionRequest.current;
    if (skipIfFresh && !save && last.ok && last.key === key && Date.now() - last.at < 15000) return;
    const id = last.id + 1;
    progressionRequest.current = { id, key, at: Date.now(), ok: false };
    const current = () => progressionRequest.current.id === id;
    if (save || progressionKey.current !== key) setProgressionLoading(true);
    Promise.resolve(save)
      .then(() => api.userProgression(identifier))
      .then((res) => {
        if (!current()) return;
        progressionKey.current = key;
        progressionRequest.current.ok = true;
        setRatingScaleV2(!!res.ratingScaleV2);
        setProgression(res.progression || []);
        // The 2v2 points carry no XP; the graph only reads their rating and rank.
        setProgression2v2((res.progression2v2 || []).map((point) => ({ ...point, totalXp: 0 })));
      })
      .catch(() => {
        // A failed refetch keeps the graph this profile already shows.
        if (!current() || progressionKey.current === key) return;
        setProgression([]);
        setProgression2v2([]);
      })
      .finally(() => { if (current()) setProgressionLoading(false); });
  }, [isOwnProfile, accountId, resolvedUsername]);
  useEffect(() => { loadProgression(false); }, [loadProgression]);
  useFocusEffect(useCallback(() => { loadProgression(true); }, [loadProgression]));

  const handleCountrySelect = (code: string) => {
    if (profileData) {
      setProfileData({ ...profileData, countryCode: code || undefined });
    }
    onRefreshUser?.();
  };

  const handleUsernameChanged = async () => {
    // Refresh auth store first (updates user.username), then re-fetch profile by accountId
    await onRefreshUser?.();
    fetchProfile();
  };

  const handleShareProfile = async () => {
    if (!profileData?.username) return;
    const url = `https://worldguessr.com/user?u=${encodeURIComponent(profileData.username)}`;
    try {
      await Share.share(Platform.OS === 'ios' ? { url } : { message: url });
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    } catch (e) {
      // ignore
    }
  };

  // For the own profile, prefer the live store totals (kept fresh by optimistic
  // game-end updates + focus reconcile) over the one-time fetched snapshot.
  const displayProfileData = profileData && isOwnProfile
    ? {
        ...profileData,
        totalXp: liveTotalXp ?? profileData.totalXp,
        gamesLen: liveGamesPlayed ?? profileData.gamesLen,
      }
    : profileData;

  // Render tab content
  const renderTabContent = (tab: TabKey) => {
    switch (tab) {
      case 'profile':
        return (
          <ProfileTab
            profileData={displayProfileData}
            playTimeSeconds={eloData?.playTimeSeconds}
            isOwnProfile={isOwnProfile}
            secret={secret}
            onLogout={onLogout}
            onChangeFlag={() => setCountryModalVisible(true)}
            onUsernameChanged={handleUsernameChanged}
            progression={progression}
            progressionLoading={progressionLoading}
            onScrollEnable={setScrollEnabled}
            viewingPublicProfile={!isOwnProfile}
          />
        );
      case 'history':
        return (
          <GameHistoryTab
            secret={secret!}
            onNavigateToUser={onNavigateToUser}
          />
        );
      case 'elo':
        return (
          <EloTab
            eloData={eloData}
            progression={progression}
            progression2v2={progression2v2}
            isPublic={!isOwnProfile}
            ratingScaleV2={ratingScaleV2}
            progressionLoading={progressionLoading}
            onScrollEnable={setScrollEnabled}
          />
        );
      case 'friends':
        return <FriendsTab onNavigateToUser={onNavigateToUser} />;
      case 'moderation':
        return (
          <ModerationTab
            secret={secret!}
            banned={user?.banned}
            banType={user?.banType}
            banExpiresAt={user?.banExpiresAt}
            banPublicNote={user?.banPublicNote}
            pendingNameChange={user?.pendingNameChange}
            pendingNameChangePublicNote={user?.pendingNameChangePublicNote}
          />
        );
      default:
        return null;
    }
  };

  return (
    // accent.deep under the photograph, not a literal #112b18: this colour is
    // only ever seen for the frame before the image paints and during a nav
    // slide, and on a public profile that frame should already be the subject's.
    // Your own profile is a tab over the root's copy of the same photo, so it
    // stays transparent and the tab cross-fade never dips to a flat colour.
    <View style={[styles.container, { backgroundColor: isOwnProfile ? 'transparent' : accent.deep }]}>
      {/* THE SUBJECT'S photograph on a public profile, the reader's own on
          theirs. Passing undefined (not null) on your own profile is what hands
          the choice back to the store — see the prop docs on SiteBackground. */}
      <SiteBackground
        style={StyleSheet.absoluteFill}
        sku={isOwnProfile ? undefined : subjectSku}
      />

      {/* Dark overlay keeps the backdrop subtle, matching the rest of the app —
          and its middle stop is the same person's wash colour, so the plate
          cannot go green over a purple photograph. */}
      <LinearGradient
        colors={accent.modalWash}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      <SafeAreaView style={styles.safeArea} edges={sheetDragHandlers ? ['left', 'right', 'bottom'] : ['top', 'left', 'right', 'bottom']}>
        {/* Initial-load spinner ONLY. On a re-open / focus refetch we already hold
            profileData, so we keep it on screen (stale-while-revalidate) and let the
            fresh data swap in place. Gating on `loading` alone would drop the existing
            profile for this full-screen spinner on every refetch — the jarring
            "stale → refreshing → identical UI" flicker we're killing here.
            (refreshAccount() rebuilds the auth-store user object on every focus, which
            churns fetchProfile's identity and re-fires it — see fetchProfile deps.) */}
        {loading && !profileData && (
          <View style={styles.centered}>
            <View style={styles.loadingCard}>
              <ActivityIndicator size="large" color="#fff" />
              <Text style={styles.loadingText}>{t('loadingProfile')}</Text>
            </View>
          </View>
        )}

        {/* Error screen ONLY when there's nothing to show. A failed BACKGROUND refetch
            keeps the existing profile up instead of flashing a full-screen error. */}
        {error && !profileData && (
          <View style={styles.centered}>
            <View style={styles.errorCard}>
              <Text style={styles.errorTitle}>{error}</Text>
              <Text style={styles.errorSubtext}>{t('profileCouldNotLoad')}</Text>
              <View style={styles.errorActions}>
                <Pressable
                  style={({ pressed }) => [styles.retryButton, pressed && { opacity: 0.8 }]}
                  onPress={fetchProfile}
                >
                  <Text style={styles.retryButtonText}>{t('retry')}</Text>
                </Pressable>
                {onBack && (
                  <Pressable
                    style={({ pressed }) => [styles.closeModalButton, pressed && { opacity: 0.8 }]}
                    onPress={onBack}
                  >
                    <Text style={styles.closeModalButtonText}>{t('close')}</Text>
                  </Pressable>
                )}
              </View>
            </View>
          </View>
        )}

        {/* Profile content stays mounted through background refetches — intentionally
            NOT gated on `loading`/`error` — so a re-open updates the data in place
            with no flicker. displayProfileData already merges the live store totals,
            so the visible stats are fresh even before the refetch resolves. */}
        {profileData && (
          <View style={styles.profileContainer}>
            {/* Sticky Header */}
            <View style={styles.header} {...sheetDragHandlers}>
              <View style={styles.usernameRow}>
                {/* Share Profile Link */}
                <Pressable
                  style={({ pressed }) => [styles.shareButton, pressed && { opacity: 0.7 }]}
                  accessibilityLabel={t('copyProfileLink')}
                  onPress={handleShareProfile}
                >
                  <Ionicons
                    name={linkCopied ? 'checkmark' : 'link'}
                    size={18}
                    color={linkCopied ? '#4CAF50' : '#fff'}
                  />
                </Pressable>
                <PlayerName
                  style={{ flexShrink: 1 }}
                  name={profileData.username}
                  countryCode={profileData.countryCode}
                  // ANIMATED: one name, on the screen a player links people to
                  // when they want the thing they bought to be seen.
                  glow={profileData.cosmetics?.equipped?.nameGlow}
                  flagSize={compactTabs ? 16 : 22}
                  gap={10}
                  numberOfLines={1}
                  textStyle={[styles.usernameText, { fontSize: compactTabs ? 17 : Math.min(30, Math.max(20, windowWidth * .036)) }]}
                />
              </View>
              {isOwnProfile && user?.stampsEnabled === true && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('shopOpenWithBalance', { count: user.stamps ?? 0 })}
                  onPress={() => router.push('/shop')}
                  style={[styles.wallet, { borderColor: accent.primary }]}
                >
                  <StampMark style={stampMarkStyle(compactTabs ? 22 : 28)} />
                  <Text style={styles.balance}>{formatCompact(user.stamps ?? 0)}</Text>
                  {!compactTabs && <Text style={styles.unit}>{t('shopStampsUnit')}</Text>}
                </Pressable>
              )}
              {onBack && (
                <Pressable
                  style={({ pressed }) => [styles.backButton, pressed && { opacity: 0.7 }]}
                  accessibilityLabel={t('close')}
                  onPress={onBack}
                >
                  <Ionicons name="close" size={22} color="#fff" />
                </Pressable>
              )}
            </View>

            {/* Sticky Tab Navigation */}
            <View style={[styles.tabBar, short && { paddingVertical: 6 }]}>
              {tabs.map((tab) => (
                <Pressable
                  key={tab.key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: activeTab === tab.key }}
                  style={[
                    styles.tabButton,
                    compactTabs && styles.compactTab,
                    short && { minHeight: 38, paddingVertical: 4 },
                    // The selected tab is chrome, so it wears the accent — web's
                    // .public-profile-nav-item.active does the same with
                    // var(--gradGreenBtn). The GLOW comes too: it spreads
                    // outside the button, so a green one left behind would ring
                    // a purple tab in the old brand colour.
                    activeTab === tab.key && [
                      styles.tabButtonActive,
                      {
                        borderColor: accent.primary,
                        shadowColor: accent.primaryTransparent,
                      },
                    ],
                  ]}
                  onPress={() => {
                    setScrollEnabled(true);
                    scrollViewRef.current?.scrollTo({ y: 0, animated: false });
                    setActiveTab(tab.key);
                    onTabChange?.(tab.key);
                  }}
                >
                  <TabHighlight active={activeTab === tab.key} color={accent.primary} />
                  <Text style={styles.tabIcon}>{tab.icon}</Text>
                  <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.tabLabel, activeTab === tab.key && styles.tabLabelActive]}>
                    {t(tab.labelKey)}
                  </Text>
                </Pressable>
              ))}
            </View>

            {/* Scrollable Tab Content */}
            <ScrollView
              ref={scrollViewRef}
              keyboardShouldPersistTaps={activeTab === 'history' ? 'handled' : 'never'}
              onLayout={e => setBodyHeight(e.nativeEvent.layout.height)}
              style={styles.tabContent}
              contentContainerStyle={styles.bodyContent}
              showsVerticalScrollIndicator={false}
            >
              <DashboardHeight.Provider value={bodyHeight}>
                {tabs.map(({ key }) => (
                  <TabPanel key={key} tab={key} active={activeTab === key}>
                    {renderTabContent(key)}
                  </TabPanel>
                ))}
              </DashboardHeight.Provider>
            </ScrollView>
          </View>
        )}
      </SafeAreaView>

      {/* Country Selector Modal */}
      {isOwnProfile && secret && (
        <CountrySelectorModal
          visible={countryModalVisible}
          onClose={() => setCountryModalVisible(false)}
          currentCountry={profileData?.countryCode || null}
          onSelect={handleCountrySelect}
          secret={secret}
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#112b18',
  },
  safeArea: {
    flex: 1,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(220, 53, 69, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 10,
  },
  loadingCard: {
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    padding: 48,
    alignItems: 'center',
    gap: 20,
    maxWidth: 400,
    width: '100%',
  },
  loadingText: {
    fontSize: 18,
    fontFamily: 'Lexend-Medium',
    color: '#fff',
  },
  errorCard: {
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    padding: 32,
    alignItems: 'center',
    maxWidth: 500,
    width: '100%',
  },
  errorTitle: {
    fontSize: 22,
    fontFamily: 'Lexend-Bold',
    color: '#ffc107',
    marginBottom: 12,
    textAlign: 'center',
  },
  errorSubtext: {
    fontSize: 16,
    fontFamily: 'Lexend',
    color: 'rgba(255, 255, 255, 0.9)',
    marginBottom: 24,
    textAlign: 'center',
  },
  errorActions: {
    flexDirection: 'row',
    gap: 12,
  },
  retryButton: {
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 25,
    backgroundColor: 'rgba(0, 123, 255, 0.2)',
    borderWidth: 2,
    borderColor: 'rgba(0, 123, 255, 0.3)',
  },
  retryButtonText: {
    color: '#4dabf7',
    fontSize: 14,
    fontFamily: 'Lexend-Medium',
  },
  closeModalButton: {
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 25,
    backgroundColor: 'rgba(220, 53, 69, 0.2)',
    borderWidth: 2,
    borderColor: 'rgba(220, 53, 69, 0.3)',
  },
  closeModalButtonText: {
    color: '#dc3545',
    fontSize: 14,
    fontFamily: 'Lexend-Medium',
  },
  profileContainer: {
    flex: 1,
    marginHorizontal: 10,
    marginTop: 4,
  },
  header: { flexDirection: 'row', gap: 8, alignItems: 'center', paddingTop: 4 },
  wallet: {
    flexDirection: 'row', gap: 5, alignItems: 'center', paddingHorizontal: 7,
    height: 40, backgroundColor: '#134320cc', borderWidth: 1, borderRadius: 13,
  },
  balance: { fontFamily: 'Lexend-Bold', fontSize: 16, color: 'white' },
  unit: { fontFamily: 'Lexend-SemiBold', fontSize: 15, color: '#d0e0da' },
  usernameRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  usernameText: {
    fontSize: 22,
    fontFamily: 'Lexend-Bold',
    color: '#fff',
    textShadowColor: 'rgba(0, 0, 0, 0.5)',
    textShadowOffset: { width: 2, height: 2 },
    textShadowRadius: 4,
  },
  shareButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  compactTab: { flexDirection: 'column', gap: 3, paddingHorizontal: 2 },
  tabBar: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 12,
  },
  tabButton: {
    flex: 1, justifyContent: 'center', minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 8,
    paddingHorizontal: 4,
    backgroundColor: 'rgba(48, 85, 75, .6)',
    borderRadius: 15,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  tabButtonActive: {
    // The three COLOURS are applied inline at the call site: they follow the
    // equipped background and a StyleSheet is frozen at module load. What is
    // left here is the geometry, which never changes.
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 1,
    shadowRadius: 15,
    elevation: 4,
  },
  tabIcon: {
    fontSize: 15,
  },
  tabLabel: {
    flexShrink: 1,
    fontSize: 12,
    fontFamily: 'Lexend-Medium',
    color: '#fff',
  },
  tabLabelActive: {
    fontFamily: 'Lexend-SemiBold',
  },
  outgoingTab: { position: 'absolute', top: 0, left: 0, right: 0 },
  tabContent: {
    flex: 1,
  },
  bodyContent: {
    paddingBottom: 10,
  },
});
