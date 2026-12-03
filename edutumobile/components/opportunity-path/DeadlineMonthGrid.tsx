import { useMemo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../context/ThemeContext';
import { buildDeadlineMonth, deadlineDayKey } from '../../lib/deadlinePresentation';
import type { DeadlineItem } from '../../packages/core/src/services/deadlines';

interface Props {
  month: Date;
  selected: Date;
  items: DeadlineItem[];
  onMonthChange: (delta: number) => void;
  onSelect: (date: Date) => void;
}

export function DeadlineMonthGrid({ month, selected, items, onMonthChange, onSelect }: Props) {
  const { t, i18n } = useTranslation('home');
  const { colors } = useTheme();
  const { leading, days, byDay } = useMemo(() => buildDeadlineMonth(month, items), [month, items]);
  const week = useMemo(() => Array.from({ length: 7 }, (_, i) =>
    new Date(2024, 0, 7 + i).toLocaleDateString(i18n.language, { weekday: 'short' })), [i18n.language]);
  const selectedKey = deadlineDayKey(selected);
  const today = deadlineDayKey(new Date());
  const cell = { width: '14.2857%' as const, alignItems: 'center' as const, justifyContent: 'center' as const, minHeight: 44 };
  return (
    <View style={{ paddingVertical: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('deadlines.previousMonth', { defaultValue: 'Previous month' })}
          onPress={() => onMonthChange(-1)} style={{ padding: 12 }}>
          <ChevronLeft size={20} color={colors.foreground} />
        </Pressable>
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={{ color: colors.foreground, fontSize: 17, fontWeight: '700' }}>
          {month.toLocaleDateString(i18n.language, { month: 'long', year: 'numeric' })}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t('deadlines.nextMonth', { defaultValue: 'Next month' })}
          onPress={() => onMonthChange(1)} style={{ padding: 12 }}>
          <ChevronRight size={20} color={colors.foreground} />
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {week.map((day, index) => <View key={index} style={[cell, { minHeight: 32 }]}>
          <Text numberOfLines={1} style={{ color: colors.textSecondary, fontSize: 11 }}>{day}</Text>
        </View>)}
        {Array.from({ length: leading }, (_, index) => <View key={`blank-${index}`} style={cell} />)}
        {days.map(day => {
          const key = deadlineDayKey(day);
          const count = byDay.get(key)?.length ?? 0;
          const active = key === selectedKey;
          const label = day.toLocaleDateString(i18n.language, { dateStyle: 'full' });
          return (
            <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: active }}
              accessibilityLabel={count ? t('deadlines.dayCount', { defaultValue: '{{date}}, deadlines: {{count}}', date: label, count }) : label}
              onPress={() => onSelect(day)} style={cell}>
              <View style={{ minWidth: 35, minHeight: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
                borderWidth: key === today || active ? 1 : 0, borderColor: colors.accent, backgroundColor: active ? colors.card : 'transparent' }}>
                <Text style={{ color: active ? colors.accent : colors.foreground, fontWeight: count ? '800' : '500' }}>{day.getDate()}</Text>
                {count > 0 && <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: colors.accent }} />}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
