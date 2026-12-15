import { View, Text, StyleSheet } from 'react-native';
import { BlurView } from 'expo-blur';
import { t } from '../../shared';
import { timeAgo } from '@shared/time/timeAgo';

// One implementation shared with web (repo-root shared/time/timeAgo.js) —
// this wrapper just binds mobile's translator. Accepts ISO strings (game
// history) or epoch ms (friends lastSeen).
export function formatTimeAgo(date: string | number): string {
  return timeAgo(t, date);
}

export function formatTime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

// ── Types ────────────────────────────────────────────────────

export interface ProgressionEntry {
  timestamp: string;
  totalXp: number;
  xpGain?: number;
  xpRank?: number;
  rankImprovement?: number;
  elo?: number;
  eloChange?: number;
  eloRank?: number;
}

// ── GlassCard ────────────────────────────────────────────────

export function GlassCard({ children, style }: { children: React.ReactNode; style?: any }) {
  return (
    <View style={[sharedStyles.glassCard, sharedStyles.glassCardShadow, style]}>
      <View style={[StyleSheet.absoluteFill, { overflow: 'hidden', borderRadius: 16 }]}>
        <BlurView
          intensity={40}
          tint="dark"
          style={StyleSheet.absoluteFill}
        />
      </View>
      <View style={{ position: 'relative', zIndex: 1 }}>{children}</View>
    </View>
  );
}

// ── StatItem ─────────────────────────────────────────────────

export function StatItem({ label, value }: { label: string; value: string }) {
  return (
    <View style={sharedStyles.statItem}>
      <Text style={sharedStyles.statItemLabel}>{label}</Text>
      <Text style={sharedStyles.statItemValue}>{value}</Text>
    </View>
  );
}

// ── Shared Styles ────────────────────────────────────────────

export const sharedStyles = StyleSheet.create({
  // Glass Card
  glassCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  glassCardShadow: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 32,
    elevation: 8,
  },
  cardTitle: {
    fontSize: 18,
    fontFamily: 'Lexend-SemiBold',
    color: '#fff',
    textAlign: 'center',
    marginBottom: 12,
    textShadowColor: 'rgba(0, 0, 0, 0.3)',
    textShadowOffset: { width: 2, height: 2 },
    textShadowRadius: 4,
  },

  // Stats Grid
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  statItem: {
    flexBasis: '47%',
    flexGrow: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
  },
  statItemLabel: {
    fontSize: 10,
    color: '#b0b0b0',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    fontFamily: 'Lexend-Medium',
    marginBottom: 4,
  },
  statItemValue: {
    fontSize: 18,
    color: '#ffd700',
    fontFamily: 'Lexend-Bold',
    textShadowColor: 'rgba(255, 215, 0, 0.3)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 10,
  },

  // Action Buttons
  actionButton: {
    paddingVertical: 14,
    paddingHorizontal: 24,
    borderRadius: 25,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionButtonText: {
    color: '#fff',
    fontSize: 14,
    fontFamily: 'Lexend-SemiBold',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
});
