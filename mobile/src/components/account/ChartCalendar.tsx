import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Animated, { FadeIn } from 'react-native-reanimated';
import { getCurrentLanguage, t } from '../../shared';
import { Pressable } from '../ui/SfxPressable';

export type DateRange = { start: string; end: string };

function dayKey(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
}

// Local calendar days match the web date inputs, even across DST changes.
export function ChartCalendar({ range, onSelect }: {
  range: DateRange;
  onSelect: (range: DateRange) => void;
}) {
  const lang = getCurrentLanguage();
  const [month, setMonth] = useState(() => range.end ? new Date(range.end + 'T00:00:00') : new Date());
  const [start, setStart] = useState('');
  const year = month.getFullYear();
  const index = month.getMonth();
  const offset = new Date(year, index, 1).getDay();
  const days = new Date(year, index + 1, 0).getDate();
  const weekday = new Intl.DateTimeFormat(lang, { weekday: 'short' });
  const longDate = new Intl.DateTimeFormat(lang, { month: 'long', day: 'numeric', year: 'numeric' });
  const today = dayKey(new Date());
  const next = dayKey(new Date(year, index + 1, 1));
  const move = (by: number) => setMonth(new Date(year, index + by, 1));

  return (
    <View>
      <View style={styles.header}>
        <Pressable accessibilityLabel={t('previous')} style={styles.arrow} onPress={() => move(-1)}>
          <Ionicons name="chevron-back" size={20} color="white" />
        </Pressable>
        <Text style={styles.label}>{month.toLocaleDateString(lang, { month: 'long', year: 'numeric' })}</Text>
        <Pressable accessibilityLabel={t('next')} style={styles.arrow} disabled={next > today} onPress={() => move(1)}>
          <Ionicons name="chevron-forward" size={20} color={next > today ? '#ffffff40' : 'white'} />
        </Pressable>
      </View>
      <Text accessibilityLiveRegion="polite" style={styles.hint}>{t(start ? 'chartEndDate' : 'chartStartDate')}</Text>
      <Animated.View key={index} entering={FadeIn.duration(150)} style={styles.grid}>
        {Array.from({ length: 7 }, (_, i) => (
          <Text key={i} adjustsFontSizeToFit numberOfLines={1} style={[styles.label, styles.weekday]}>
            {weekday.format(new Date(2023, 0, 1 + i))}
          </Text>
        ))}
        {Array.from({ length: offset + days }, (_, i) => {
          const day = i - offset + 1;
          if (day < 1) return <View key={i} style={styles.day} />;
          const date = new Date(year, index, day);
          const key = dayKey(date);
          const selected = start ? key === start : key >= range.start && key <= range.end;
          return (
            <Pressable key={i} disabled={key > today} accessibilityRole="button"
              accessibilityLabel={longDate.format(date)} accessibilityState={{ selected }}
              style={[styles.day, selected && styles.selected, key > today && styles.disabled]}
              onPress={() => {
                if (!start) setStart(key);
                else onSelect(key < start ? { start: key, end: start } : { start, end: key });
              }}>
              <Text style={styles.label}>{day}</Text>
            </Pressable>
          );
        })}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  arrow: { padding: 12 },
  label: { color: 'white', textAlign: 'center', fontFamily: 'Lexend-SemiBold', fontSize: 14 },
  hint: { color: '#b5dac8', textAlign: 'center', fontFamily: 'Lexend', marginBottom: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  weekday: { width: '14.28%', fontSize: 12, opacity: .7, marginBottom: 6 },
  day: { width: '14.28%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  selected: { backgroundColor: '#388545' },
  disabled: { opacity: .3 },
});
