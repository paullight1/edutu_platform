import { useCallback, useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, Text, View, type LayoutRectangle } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Compass, Plus } from 'lucide-react-native';
import { useTheme } from '../context/ThemeContext';
import { AnimatedPressable } from '../ui/AnimatedPressable';
import { PLAN_SECTIONS, type PlanSection } from './planSections';

const TAB_INSET = 18;

export function PlanWorkspaceHeader({ section, onSelect, reducedMotion }: {
  section: PlanSection;
  onSelect: (section: PlanSection) => void;
  reducedMotion: boolean;
}) {
  const { colors } = useTheme();
  const { t } = useTranslation('home');
  const router = useRouter();
  const tabs = useRef<ScrollView>(null);
  const viewport = useRef(0);
  const scrollOffset = useRef(0);
  const tabLayouts = useRef<Partial<Record<PlanSection, LayoutRectangle>>>({});
  const ActionIcon = section === 'goals' || section === 'roadmaps' ? Plus : Compass;
  const actionRoute = section === 'goals' ? '/goals/add' : section === 'roadmaps' ? '/creator-dashboard' : '/opportunities';
  const actionLabel = t(section === 'goals' ? 'myPlan.createGoal' : section === 'roadmaps' ? 'myPlan.createRoadmap' : 'myPlan.explore');

  const revealTab = useCallback((animated: boolean) => {
    const tab = tabLayouts.current[section];
    const width = viewport.current;
    if (!tab || !width) return;
    const start = tab.x - TAB_INSET;
    const end = tab.x + tab.width + TAB_INSET;
    const offset = scrollOffset.current;
    let nextOffset = offset;
    if (start < offset) nextOffset = start;
    else if (end > offset + width) nextOffset = end - width;
    if (nextOffset !== offset) {
      tabs.current?.scrollTo({ x: Math.max(0, nextOffset), animated });
    }
  }, [section]);

  useEffect(() => {
    revealTab(!reducedMotion);
  }, [revealTab, reducedMotion]);

  return (
    <View>
      <View style={s.headingRow}>
        <Text accessibilityRole="header" style={[s.title, { color: colors.foreground }]}>{t('myPlan.title')}</Text>
        <AnimatedPressable accessibilityRole="button" accessibilityLabel={actionLabel}
          focusColor={colors.accent} scaleTo={reducedMotion ? 1 : undefined} onPress={() => router.navigate(actionRoute)}
          style={s.add}>
          <ActionIcon size={21} color={colors.accent} />
        </AnimatedPressable>
      </View>
      <ScrollView ref={tabs} horizontal showsHorizontalScrollIndicator={false} style={s.scroll}
        contentContainerStyle={s.sections} accessibilityRole="tablist"
        scrollEventThrottle={32} onScroll={({ nativeEvent }) => { scrollOffset.current = nativeEvent.contentOffset.x; }}
        onLayout={({ nativeEvent }) => {
          viewport.current = nativeEvent.layout.width;
          revealTab(false);
        }}>
        {PLAN_SECTIONS.map((key) => (
          <AnimatedPressable key={key} accessibilityRole="tab"
            accessibilityState={{ selected: section === key }} accessibilityLabel={t(`myPlan.${key}`)}
            hapticFeedback="selection" focusColor={colors.accent} scaleTo={reducedMotion ? 1 : undefined}
            onLayout={({ nativeEvent }) => {
              tabLayouts.current[key] = nativeEvent.layout;
              if (key === section) revealTab(false);
            }}
            onPress={() => onSelect(key)}
            style={[s.section, { borderBottomColor: section === key ? colors.accent : 'transparent' }]}>
            <Text style={[s.sectionLabel, { color: section === key ? colors.foreground : colors.textSecondary, fontWeight: '500' }]}>
              {t(`myPlan.${key}`)}
            </Text>
          </AnimatedPressable>
        ))}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  headingRow: { paddingHorizontal: 18, paddingTop: 6, paddingBottom: 2, flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { flex: 1, fontSize: 28, fontWeight: '500', letterSpacing: -0.8 },
  add: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  scroll: { flexGrow: 0 },
  sections: { paddingHorizontal: TAB_INSET, gap: 12 },
  section: { minHeight: 44, justifyContent: 'center', borderBottomWidth: 2 },
  sectionLabel: { fontSize: 14 },
});
