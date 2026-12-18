import { ProfileDashboard, ProfileScore, RankRibbon } from './ProfileDashboard';
import { ProgressionGraph } from './ProgressionGraph';
import { formatPlayTime, joinedAgo } from '@shared/profile/series';
import { useState, useEffect, type ReactNode } from 'react';
import {
  View,
  Text,
  Alert,
  TextInput,
  Modal,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Pressable } from '../ui/SfxPressable';
import Ionicons from '@expo/vector-icons/Ionicons';
import { t, validateUsername, USERNAME_MAX_LENGTH, USERNAME_LEN } from '../../shared';
import { api } from '../../services/api';
import type { ProgressionEntry } from './shared';
import CountryFlag from '../CountryFlag';

interface ProfileTabProps {
  playTimeSeconds?: number | null;
  profileData: {
    username?: string;
    totalXp?: number;
    createdAt?: string;
    gamesLen?: number;
    gamesPlayed?: number;
    profileViews?: number;
    canChangeUsername?: boolean;
    daysUntilNameChange?: number;
    recentChange?: boolean;
    countryCode?: string;
    pendingNameChange?: boolean;
    pendingNameChangePublicNote?: string;
    /**
     * Career high on the RETIRED Season 0 scale (0-20,000). Not comparable to
     * the Season 1 rating shown on the ELO tab, which tops out around 1,600.
     * Optional and frequently absent: accounts created after the migration have
     * no Season 0 and the field stays null.
     */
    seasonPeakElo?: number | null;
    /** Tier name at that Season 0 peak, e.g. "Nomad". */
    seasonPeakLeague?: string | null;
    /**
     * CLOSING rating on the old scale (`elo_s0`), shown in the OG badge's card.
     * A different and usually smaller number than seasonPeakElo. Every row of
     * that card renders independently, so a payload missing one field drops that
     * row rather than the card.
     */
    season0Elo?: number | null;
    /**
     * Closing PLACE on the Season 0 ladder, from the frozen rank table the
     * server owns (shared/season0/rankTable.js). Null until that table has been
     * exported, and null for accounts the Hall of Fame excludes. Never derived
     * from the live rank — that ranks a different ladder.
     */
    season0Rank?: number | null;
    /**
     * The OG badge. Resolved SERVER-SIDE (api/publicProfile.js, from
     * shared/season0/rank.js) and true for every account that was here for
     * Season 0, not just the ones the compensation script stamped. Only ever
     * `true` grants it; the widening happens on the server so this screen and
     * the web profile cannot drift apart over who counts as a veteran.
     */
    ogAccount?: boolean;
  } | null;
  isOwnProfile: boolean;
  secret?: string;
  onLogout?: () => void;
  onChangeFlag?: () => void;
  onUsernameChanged?: () => void;
  progression: ProgressionEntry[];
  progressionLoading: boolean;
  onScrollEnable?: (enabled: boolean) => void;
  viewingPublicProfile?: boolean;
}

interface ExistingRequest {
  requestedUsername: string;
  status: 'pending' | 'rejected';
  rejectionReason?: string;
  rejectionCount?: number;
  createdAt: string;
}

export default function ProfileTab({
  profileData,
  playTimeSeconds,
  isOwnProfile,
  secret,
  onLogout,
  onChangeFlag,
  onUsernameChanged,
  progression,
  progressionLoading,
  onScrollEnable,
  viewingPublicProfile,
}: ProfileTabProps) {
  const [changingName, setChangingName] = useState(false);
  const [nameModalVisible, setNameModalVisible] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalLoading, setModalLoading] = useState(false);
  const [existingRequest, setExistingRequest] = useState<ExistingRequest | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  // The compact OG badge opens the same detail card web reveals on hover.
  const [ogCardOpen, setOgCardOpen] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);

  if (!profileData) return null;

  const gamesCount = profileData.gamesLen ?? profileData.gamesPlayed ?? 0;

  // ── THE OG BADGE.
  //
  // ONE CHIP, and everything else on the card under it. A second chip used to
  // print the career peak as a big gold number while the card three rows down
  // already said "Peak rating" — one fact in two places on one screen. The chip
  // went; put anything new in a card row. Mirrors components/publicProfile.js on
  // web — keep the two in step.
  //
  // THE LABELLING IS THE FEATURE. `seasonPeakElo` is on the retired 0-20,000
  // scale; the live rating one tab away is on the 100-1,600 one. A player who
  // reads the big dead number as their current rating concludes we took 18,400
  // points off them. Inside the card the row labels plus the closing note carry
  // that, and there is no tooltip on a phone to fall back on, so no Season 0
  // number is ever rendered here without words around it.
  //
  // `> 0`, not `!= null`: post-migration signups have null here and a 0 would
  // render a "Peak rating: 0" row, which is a lie. Nothing is EVER derived from
  // the current rating.
  const peakRaw = Number(profileData.seasonPeakElo);
  const hasSeasonPeak = Number.isFinite(peakRaw) && peakRaw > 0;
  const seasonPeakLeague =
    typeof profileData.seasonPeakLeague === 'string' && profileData.seasonPeakLeague.trim()
      ? profileData.seasonPeakLeague
      : null;
  // Strict `=== true`, and the server decides who gets it — see the prop docs.
  const isOg = profileData.ogAccount === true;
  // Season 0 CLOSING rating. Same `> 0` test as the peak and the same reason: a
  // "Final rating: 0" row would be a lie rather than an absence.
  const finalRaw = Number(profileData.season0Elo);
  const hasSeason0Final = Number.isFinite(finalRaw) && finalRaw > 0;
  // Closing place on that ladder. Same test, same reason.
  const rankRaw = Number(profileData.season0Rank);
  const hasSeason0Rank = Number.isFinite(rankRaw) && rankRaw > 0;
  // Month + year only. The join date on an OG profile is a badge of tenure, not
  // a record, and the exact day is nobody's business.
  const joinedDate = profileData.createdAt ? new Date(profileData.createdAt) : null;
  const joinedMonth =
    joinedDate && !Number.isNaN(joinedDate.getTime())
      ? joinedDate.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
      : null;

  const handleChangeName = async () => {
    if (!secret) return;
    setNewUsername('');
    setModalError(null);
    setSubmitSuccess(false);
    setExistingRequest(null);
    setNameModalVisible(true);

    // For forced name changes, check existing request status
    if (profileData.pendingNameChange) {
      setCheckingStatus(true);
      try {
        const status = await api.checkNameChangeStatus(secret);
        if (status.request) {
          setExistingRequest(status.request as ExistingRequest);
        }
      } catch {
        // Silently fail — user can still submit
      } finally {
        setCheckingStatus(false);
      }
    }
  };

  const submitNameChange = async () => {
    if (!secret || !newUsername.trim()) return;

    const trimmed = newUsername.trim();
    const validationError = validateUsername(trimmed);
    if (validationError) {
      setModalError(validationError);
      return;
    }

    setModalLoading(true);
    setModalError(null);

    try {
      const response = await api.setName(secret, trimmed);
      if (response.message) {
        setModalError(response.message);
      } else if (response.pendingReview) {
        // Forced name change — submitted for review
        setSubmitSuccess(true);
        setExistingRequest({ requestedUsername: trimmed, status: 'pending', createdAt: new Date().toISOString() });
      } else {
        // Normal name change — immediate success
        setNameModalVisible(false);
        Alert.alert(t('success'), t('nameChanged'));
        onUsernameChanged?.();
      }
    } catch {
      setModalError(t('errorOccurredTryAgain'));
    } finally {
      setModalLoading(false);
    }
  };

  const xpRank = progression[progression.length - 1]?.xpRank ?? 0;
  const handleLogout = () => {
    Alert.alert(
      t('logOut'),
      t('logoutConfirm'),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('logOut'),
          style: 'destructive',
          onPress: () => onLogout?.(),
        },
      ]
    );
  };

  return (
    <View style={{ gap: 20 }}>
      <ProfileDashboard chart={
        <ProgressionGraph isPublic={viewingPublicProfile} data={progression} loading={progressionLoading} mode="xp" onChartTouch={onScrollEnable} />
      }>
        <ProfileScore value={profileData.totalXp ?? 0} unit={t('xp')} xp hasRank={xpRank > 0} />
        {xpRank > 0 && <RankRibbon rank={xpRank} label={t('xpRank')} />}
        <View style={styles.facts}>
          <Fact
            icon="time-outline"
            label={t('profileJoined')}
            value={joinedAgo(profileData.createdAt, t)}
            trailing={isOg && (
              <Pressable
                style={[styles.ogBadge, ogCardOpen && styles.ogBadgeOpen]}
                onPress={() => setOgCardOpen((v) => !v)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`OG — ${t('ogBadgeLabel')}`}
                accessibilityState={{ expanded: ogCardOpen }}
              >
                <Ionicons name="star" size={11} color="#ffd700" />
                <Text style={styles.ogBadgeText}>OG</Text>
              </Pressable>
            )}
          />
          {isOg && ogCardOpen && (
            <View style={styles.ogCard}>
              {joinedMonth && (
                <View style={styles.ogCardRow}>
                  <Text style={styles.ogCardRowLabel}>{t('ogCardJoined')}</Text>
                  <Text style={styles.ogCardRowValue}>{joinedMonth}</Text>
                </View>
              )}
              {hasSeason0Final && (
                <View style={styles.ogCardRow}>
                  <Text style={styles.ogCardRowLabel}>{t('ogCardFinal')}</Text>
                  <Text style={styles.ogCardRowValue}>{Math.round(finalRaw).toLocaleString()}</Text>
                </View>
              )}
              {hasSeason0Rank && (
                <View style={styles.ogCardRow}>
                  <Text style={styles.ogCardRowLabel}>{t('ogCardRank')}</Text>
                  <Text style={styles.ogCardRowValue}>#{Math.round(rankRaw).toLocaleString()}</Text>
                </View>
              )}
              {hasSeasonPeak && (
                <View style={styles.ogCardRow}>
                  <Text style={styles.ogCardRowLabel}>{t('ogCardPeak')}</Text>
                  <Text style={styles.ogCardRowValue}>{Math.round(peakRaw).toLocaleString()}</Text>
                </View>
              )}
              {seasonPeakLeague && (
                <View style={styles.ogCardRow}>
                  <Text style={styles.ogCardRowLabel}>{t('ogCardPeakLeague')}</Text>
                  <Text style={styles.ogCardRowValue}>{seasonPeakLeague}</Text>
                </View>
              )}
              <Text style={styles.ogCardNote}>{t('ogBadgeNote')}</Text>
            </View>
          )}
          <Fact icon="game-controller" label={t('profileGames')} value={gamesCount.toLocaleString()} />
          <Fact icon="hourglass-outline" label={t('profileTime')} value={formatPlayTime(playTimeSeconds, t)} />
          {viewingPublicProfile && profileData.profileViews != null && (
            <Fact icon="people" label={t('profileViews')} value={profileData.profileViews.toLocaleString()} />
          )}
        </View>
        {isOwnProfile && (
          <View style={styles.actions}>
            {(profileData.pendingNameChange || profileData.canChangeUsername) && (
              <Pressable
                style={[styles.edit, profileData.pendingNameChange && { backgroundColor: '#bd6216' }]}
                onPress={handleChangeName}
                disabled={changingName}
              >
                {changingName ? <ActivityIndicator color="white" /> : (
                  <>
                    <Ionicons name={profileData.pendingNameChange ? 'warning' : 'pencil'} size={17} color="white" />
                    <Text style={styles.editLabel} adjustsFontSizeToFit numberOfLines={2}>
                      {t(profileData.pendingNameChange ? 'changeNameRequired' : 'changeName')}
                    </Text>
                  </>
                )}
              </Pressable>
            )}
            <Pressable style={styles.edit} onPress={onChangeFlag}>
              {profileData.countryCode ? <CountryFlag countryCode={profileData.countryCode} size={20} />
                : <Ionicons name="flag" size={17} color="white" />}
              <Text style={styles.editLabel} adjustsFontSizeToFit numberOfLines={2}>
                {t(profileData.countryCode ? 'changeFlag' : 'setFlag')}
              </Text>
            </Pressable>
          </View>
        )}
      </ProfileDashboard>
      {isOwnProfile && (
        <>
          {/* Recent change warning */}
          {!profileData.pendingNameChange && profileData.recentChange && (
            <View style={styles.warningCard}>
              <Text style={styles.warningText}>
                {t('recentChange')}
              </Text>
            </View>
          )}

          {/* Name change cooldown warning */}
          {!profileData.pendingNameChange && !profileData.canChangeUsername && profileData.daysUntilNameChange != null && profileData.daysUntilNameChange > 0 && (
            <View style={styles.warningCard}>
              <Text style={styles.warningText}>
                {t('nameChangeCooldown', { days: profileData.daysUntilNameChange })}
              </Text>
            </View>
          )}

        </>
      )}
      {/* Logout Button (own profile only) */}
      {isOwnProfile && (
        <Pressable
          style={({ pressed }) => [
            styles.logoutButton,
            pressed && { opacity: 0.8 },
          ]}
          onPress={handleLogout}
        >
          <Text style={styles.logoutText}>{t('logOut')}</Text>
        </Pressable>
      )}

      {/* Name Change Modal */}
      <Modal
        visible={nameModalVisible}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setNameModalVisible(false)}
      >
        <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={styles.modalCard}>
            {/* Close button */}
            <Pressable
              style={({ pressed }) => [styles.modalCloseBtn, pressed && { opacity: 0.6 }]}
              onPress={() => setNameModalVisible(false)}
            >
              <Text style={styles.modalCloseBtnText}>×</Text>
            </Pressable>
            <ScrollView showsVerticalScrollIndicator={false}>
              <Text style={styles.modalTitle}>
                {t(profileData.pendingNameChange ? 'usernameChangeRequired' : 'changeName')}
              </Text>

              {/* Forced change description */}
              {profileData.pendingNameChange && (
                <Text style={styles.modalSubtext}>
                  {t('usernameFlaggedMobileExplanation')}
                </Text>
              )}

              {/* Public note from moderator */}
              {profileData.pendingNameChange && profileData.pendingNameChangePublicNote && (
                <View style={styles.reasonBox}>
                  <Text style={styles.reasonText}>
                    {t('reason')}: {profileData.pendingNameChangePublicNote}
                  </Text>
                </View>
              )}

              {/* Loading status check */}
              {checkingStatus && (
                <View style={{ alignItems: 'center', paddingVertical: 12 }}>
                  <ActivityIndicator color="#fff" size="small" />
                </View>
              )}

              {/* Pending review state */}
              {!checkingStatus && existingRequest?.status === 'pending' && (
                <View style={styles.pendingBox}>
                  <Text style={styles.pendingTitle}>{t('awaitingApproval')}</Text>
                  <Text style={styles.pendingText}>
                    {t('nameChangeUnderReview', { name: existingRequest.requestedUsername })}
                  </Text>
                  <Text style={styles.pendingNote}>
                    {t('nameChangeApprovalEta')}
                  </Text>
                  <View style={styles.divider}>
                    <Text style={styles.dividerText}>{t('orSubmitDifferentName')}</Text>
                  </View>
                </View>
              )}

              {/* Rejected state */}
              {!checkingStatus && existingRequest?.status === 'rejected' && (
                <View style={styles.rejectedBox}>
                  <Text style={styles.rejectedTitle}>{t('nameRejected')}</Text>
                  <Text style={styles.rejectedText}>
                    {t('nameChangeRejectedBody', { name: existingRequest.requestedUsername })}
                  </Text>
                  {existingRequest.rejectionReason && (
                    <Text style={styles.rejectedReason}>
                      {t('reason')}: {existingRequest.rejectionReason}
                    </Text>
                  )}
                  <Text style={styles.pendingNote}>
                    {t('chooseDifferentUsername')}
                  </Text>
                </View>
              )}

              {/* Success after fresh submission */}
              {submitSuccess && !existingRequest?.status ? (
                <View style={styles.successBox}>
                  <Text style={styles.successTitle}>{t('requestSubmitted')}</Text>
                  <Text style={styles.successText}>
                    {t('nameChangeSubmittedForReview')}
                  </Text>
                </View>
              ) : (
                <>
                  {/* Input */}
                  <TextInput
                    style={styles.modalInput}
                    placeholder={t('enterNewName')}
                    placeholderTextColor="rgba(255,255,255,0.4)"
                    value={newUsername}
                    onChangeText={(text) => {
                      setNewUsername(text);
                      setModalError(null);
                    }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoFocus
                    maxLength={USERNAME_MAX_LENGTH}
                    editable={!modalLoading}
                  />
                  <Text style={styles.hintText}>
                    {t('usernameRulesHint', USERNAME_LEN)}
                  </Text>

                  {/* Error */}
                  {modalError && (
                    <View style={styles.errorBox}>
                      <Text style={styles.errorText}>{modalError}</Text>
                    </View>
                  )}

                  {/* Buttons */}
                  <View style={styles.modalButtons}>
                    {!profileData.pendingNameChange && (
                      <Pressable
                        style={[styles.modalButton, styles.modalButtonCancel]}
                        onPress={() => setNameModalVisible(false)}
                        disabled={modalLoading}
                      >
                        <Text style={styles.modalButtonText}>{t('cancel')}</Text>
                      </Pressable>
                    )}
                    <Pressable
                      style={[styles.modalButton, styles.modalButtonConfirm, (!newUsername.trim() || modalLoading) && { opacity: 0.5 }]}
                      onPress={submitNameChange}
                      disabled={!newUsername.trim() || modalLoading}
                    >
                      {modalLoading ? (
                        <ActivityIndicator color="#fff" size="small" />
                      ) : (
                        <Text style={styles.modalButtonText}>
                          {profileData.pendingNameChange ? t('submit') : t('change')}
                        </Text>
                      )}
                    </Pressable>
                  </View>
                </>
              )}

              {/* Contact support */}
              {profileData.pendingNameChange && (
                <Text style={styles.contactText}>
                  {t('needHelpContactSupport')}
                </Text>
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

function Fact({ icon, label, value, trailing }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string; trailing?: ReactNode }) {
  return (
    <View style={styles.fact}>
      <Ionicons name={icon} size={22} color="white" />
      <Text style={[styles.label, trailing ? styles.labelKeep : null]}>{label}</Text>
      {trailing ? (
        // Where the row is tight the badge drops under the value (wrap-reverse); the label never breaks mid-word.
        <View style={styles.valueGroup}>
          {trailing}
          <Text style={styles.value}>{value}</Text>
        </View>
      ) : (
        <Text style={[styles.value, styles.valueCap]}>{value}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  facts: { width: '96%', maxWidth: 540, gap: 16 },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  label: { color: '#fff', fontSize: 16, fontFamily: 'Lexend-Medium', flex: 1 },
  labelKeep: { flexShrink: 0, flexBasis: 'auto' },
  value: { color: '#fff', fontSize: 17, fontFamily: 'Lexend-Bold', textAlign: 'right' },
  valueCap: { maxWidth: '50%' },
  valueGroup: { flexShrink: 1, flexDirection: 'row', flexWrap: 'wrap-reverse', alignItems: 'center', justifyContent: 'flex-end', columnGap: 8, rowGap: 4 },
  ogBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255, 215, 0, 0.4)',
    backgroundColor: 'rgba(255, 215, 0, 0.07)',
  },
  ogBadgeOpen: {
    borderColor: 'rgba(255, 215, 0, 0.8)',
  },
  ogBadgeText: {
    color: '#ffd700',
    fontSize: 12,
    lineHeight: 14,
    letterSpacing: 1,
    fontFamily: 'Lexend-SemiBold',
  },
  // The detail remains inline on mobile because a hover popover has no stable
  // touch equivalent. It opens directly under the joined row that owns it.
  ogCard: {
    gap: 5,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 215, 0, 0.3)',
    backgroundColor: '#080a09',
  },
  ogCardRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 16,
  },
  ogCardRowLabel: {
    color: 'rgba(255, 255, 255, 0.55)',
    fontSize: 13,
    fontFamily: 'Lexend',
  },
  ogCardRowValue: {
    color: 'rgba(255, 255, 255, 0.95)',
    fontSize: 13,
    fontFamily: 'Lexend-SemiBold',
    // Final and peak are read as a pair down the right edge.
    fontVariant: ['tabular-nums'],
  },
  ogCardNote: {
    marginTop: 6,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.1)',
    color: 'rgba(255, 255, 255, 0.5)',
    fontSize: 11,
    lineHeight: 16,
    fontFamily: 'Lexend',
  },
  actions: { marginTop: 12, flexDirection: 'row', gap: 10, width: '100%', maxWidth: 580 },
  edit: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    minHeight: 44, padding: 6, borderRadius: 15, borderWidth: 1, borderColor: '#7dde85',
    backgroundColor: '#238337',
  },
  editLabel: { flexShrink: 1, fontFamily: 'Lexend-Bold', fontSize: 14, color: 'white', textAlign: 'center' },
  logoutText: { fontFamily: 'Lexend-SemiBold', fontSize: 15, color: 'white' },
  logoutButton: {
    minHeight: 42,
    alignSelf: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 25,
    backgroundColor: 'rgba(220, 53, 69, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(220, 100, 110, 0.45)',
  },
  warningCard: {
    backgroundColor: 'rgba(255, 193, 7, 0.1)',
    borderRadius: 8,
    padding: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 193, 7, 0.3)',
  },
  warningText: {
    color: '#ffc107',
    fontSize: 13,
    fontFamily: 'Lexend',
    textAlign: 'center',
  },
  // Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCloseBtn: {
    position: 'absolute',
    top: 12,
    right: 12,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.15)',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 10,
  },
  modalCloseBtnText: {
    color: '#fff',
    fontSize: 20,
    fontWeight: 'bold',
    lineHeight: 22,
  },
  modalCard: {
    backgroundColor: 'rgba(36, 87, 52, 0.95)',
    borderRadius: 24,
    padding: 24,
    width: '100%',
    maxWidth: 400,
    maxHeight: '80%',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  modalTitle: {
    color: '#fff',
    fontSize: 20,
    fontFamily: 'Lexend-SemiBold',
    textAlign: 'center',
    marginBottom: 8,
  },
  modalSubtext: {
    color: '#ffc107',
    fontSize: 14,
    fontFamily: 'Lexend',
    textAlign: 'center',
    marginBottom: 12,
    lineHeight: 20,
  },
  reasonBox: {
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
    borderRadius: 8,
    padding: 12,
    marginBottom: 12,
  },
  reasonText: {
    color: '#e0e0e0',
    fontSize: 13,
    fontFamily: 'Lexend',
  },
  pendingBox: {
    backgroundColor: 'rgba(210, 153, 34, 0.15)',
    borderWidth: 1,
    borderColor: '#d29922',
    borderRadius: 10,
    padding: 14,
    marginBottom: 12,
  },
  pendingTitle: {
    color: '#d29922',
    fontSize: 16,
    fontFamily: 'Lexend-SemiBold',
    marginBottom: 6,
  },
  pendingText: {
    color: '#fff',
    fontSize: 14,
    fontFamily: 'Lexend',
    marginBottom: 6,
  },
  pendingNote: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 13,
    fontFamily: 'Lexend',
  },
  divider: {
    alignItems: 'center',
    marginTop: 14,
  },
  dividerText: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: 12,
    fontFamily: 'Lexend',
  },
  rejectedBox: {
    backgroundColor: 'rgba(248, 81, 73, 0.15)',
    borderWidth: 1,
    borderColor: '#f85149',
    borderRadius: 10,
    padding: 14,
    marginBottom: 12,
  },
  rejectedTitle: {
    color: '#f85149',
    fontSize: 16,
    fontFamily: 'Lexend-SemiBold',
    marginBottom: 6,
  },
  rejectedText: {
    color: '#fff',
    fontSize: 14,
    fontFamily: 'Lexend',
    marginBottom: 6,
  },
  rejectedReason: {
    color: '#f85149',
    fontSize: 13,
    fontFamily: 'Lexend',
    fontStyle: 'italic',
    marginBottom: 6,
  },
  successBox: {
    backgroundColor: 'rgba(63, 185, 80, 0.15)',
    borderWidth: 1,
    borderColor: '#3fb950',
    borderRadius: 10,
    padding: 14,
    marginBottom: 12,
  },
  successTitle: {
    color: '#3fb950',
    fontSize: 16,
    fontFamily: 'Lexend-SemiBold',
    marginBottom: 6,
  },
  successText: {
    color: '#fff',
    fontSize: 14,
    fontFamily: 'Lexend',
  },
  modalInput: {
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    borderRadius: 12,
    padding: 14,
    color: '#fff',
    fontSize: 16,
    fontFamily: 'Lexend',
    marginBottom: 4,
    marginTop: 8,
  },
  hintText: {
    color: 'rgba(255,255,255,0.4)',
    fontSize: 11,
    fontFamily: 'Lexend',
    marginBottom: 12,
    marginLeft: 4,
  },
  errorBox: {
    backgroundColor: 'rgba(248, 81, 73, 0.15)',
    borderWidth: 1,
    borderColor: '#f85149',
    borderRadius: 8,
    padding: 10,
    marginBottom: 12,
  },
  errorText: {
    color: '#f85149',
    fontSize: 13,
    fontFamily: 'Lexend',
    textAlign: 'center',
  },
  modalButtons: {
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'center',
  },
  modalButton: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  modalButtonCancel: {
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  modalButtonConfirm: {
    backgroundColor: '#28a745',
  },
  modalButtonText: {
    color: '#fff',
    fontFamily: 'Lexend-SemiBold',
    fontSize: 15,
  },
  contactText: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: 12,
    fontFamily: 'Lexend',
    textAlign: 'center',
    marginTop: 16,
  },
});
