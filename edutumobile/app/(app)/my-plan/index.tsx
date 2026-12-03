import { ScrollView, StyleSheet, Text, View, Pressable } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { CalendarDays } from 'lucide-react-native';
import { StateView } from '../../../components/state';
import { Skeleton } from '../../../components/ui/Skeleton';
import { PlanWorkspaceHeader } from '../../../components/opportunity-path/PlanWorkspaceHeader';
import { PlanPager } from '../../../components/opportunity-path/PlanPager';
import { PLAN_SECTIONS, planSectionIndex, type PlanSection } from '../../../components/opportunity-path/planSections';
import { PlanRefresh } from '../../../components/opportunity-path/PlanRefresh';
import { useMotion } from '../../../hooks/useMotion';
import { ApplicationsPanel } from '../applied';
import { DeadlinesPanel } from '../deadlines';
import { GoalsPanel } from '../goals';
import { RoadmapsPanel } from '../roadmaps';
import { PlanGoalPreview } from '../../../components/opportunity-path/PlanGoalPreview';
import { withAlpha } from '../../../components/ui/BottomScrim';
import { useTheme } from '../../../components/context/ThemeContext';
import JourneyCard from '../../../components/opportunity-path/JourneyCard';
import { PLAN_STAGES, planPalette } from '../../../components/opportunity-path/planPresentation';
import { usePlanJourneys } from '../../../hooks/usePlanJourneys';
import { getDeadlineBadge } from '@edutu/core/src/utils/deadline';
import type { OpportunityJourneyView } from '@edutu/core/src/types/opportunityJourney';

const STAGES = PLAN_STAGES.map(({ key }) => key);
const STAT_ROWS = [PLAN_STAGES.slice(0, 2), PLAN_STAGES.slice(2)];
const STAGE_COLOR = {
  blue: 'accent',
  violet: 'primary',
  mint: 'success',
  peach: 'warning',
} as const;

export default function MyPlanScreen() {
  const { colors } = useTheme();
  const { section } = useLocalSearchParams<{ section?: string }>();
  const motion = useMotion();
  const routePage = planSectionIndex(section);
  const [selection, setSelection] = useState(() => ({ routePage, page: routePage }));
  const page = selection.routePage === routePage ? selection.page : routePage;
  if (selection.routePage !== routePage) setSelection({ routePage, page: routePage });
  const selectPage = (next: number) => setSelection((current) =>
    current.routePage === routePage && current.page === next ? current : { routePage, page: next });
  const selectSection = (next: PlanSection) => selectPage(planSectionIndex(next));

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      <PlanWorkspaceHeader section={PLAN_SECTIONS[page]} onSelect={selectSection} reducedMotion={motion.reduced} />
      <PlanPager page={page} onPageChange={selectPage} reducedMotion={motion.reduced} renderPage={(screen) => {
        switch (screen) {
          case 'applications': return <ApplicationsPanel workspace active={PLAN_SECTIONS[page] === 'applications'} />;
          case 'deadlines': return <DeadlinesPanel workspace />;
          case 'goals': return <GoalsPanel workspace />;
          case 'roadmaps': return <RoadmapsPanel workspace />;
          default: return <PlanOverview active={page === 0} onSelect={selectSection} />;
        }
      }} />
    </SafeAreaView>
  );
}

function PlanOverview({ active, onSelect }: { active: boolean; onSelect: (section: PlanSection) => void }) {
  const { colors, isDark } = useTheme();
  const { t } = useTranslation('home');
  const { userId } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { reads, loading, refreshing, signedIn, refresh } = usePlanJourneys(STAGES, active);
  const palette = planPalette(isDark);
  const pursuing = reads.pursuing?.data;
  const unavailable = !loading && STAGES.some(stage => !reads[stage]?.data);
  const stale = STAGES.some(stage => reads[stage]?.isStale);
  const candidates = [...(pursuing ?? []), ...(reads.discover?.data ?? [])];
  const deadlines = new Set(candidates.filter(item => {
    const deadline = getDeadlineBadge(typeof item.opportunity.deadline === 'string' ? item.opportunity.deadline : null);
    return deadline.daysLeft !== null && deadline.daysLeft >= 0 && deadline.daysLeft <= 7;
  }).map(item => item.journey.id)).size;
  const deadlineLabel = deadlines === 1
    ? t('myPlan.deadlineWithinWeek', { defaultValue: '1 deadline in the next 7 days' })
    : t('myPlan.deadlinesWithinWeek', { defaultValue: '{{count}} deadlines in the next 7 days', count: deadlines });
  const openJourney = (item: OpportunityJourneyView) =>
    router.push({ pathname: '/my-plan/[id]', params: { id: item.journey.id } });

  return (
    <PlanRefresh workspace refreshing={refreshing} onRefresh={refresh} color={colors.accent}>{(scrollProps) => (
      <ScrollView {...scrollProps} style={styles.screen} showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 76 }]}>
        <View style={styles.stats} testID="plan-overview-cards">
          {STAT_ROWS.map((row, rowIndex) => (
            <View key={row[0].key} style={styles.statRow}>
              {row.map(({ key, label, tone }, index) => {
                const count = reads[key]?.data?.length;
                const stageColor = colors[STAGE_COLOR[tone]];
                const stageLabel = t(`myPlan.stages.${key}`, { defaultValue: label });
                return (
                  <Pressable key={key} accessibilityRole="button"
                    accessibilityLabel={`${stageLabel}, ${count ?? (loading ? 'loading' : 'count unavailable')}`}
                    accessibilityHint="Opens this list of opportunities"
                    onPress={() => router.push({ pathname: '/my-plan/stage/[stage]', params: { stage: key } })}
                    style={({ pressed }) => [styles.stat, {
                      flex: rowIndex === 1 && index === 0 ? 1.12 : 1,
                      backgroundColor: withAlpha(stageColor, isDark ? 0.18 : 0.10), opacity: pressed ? 0.82 : 1,
                    }]}>
                    <View style={styles.countSlot}>
                      {loading && count === undefined
                        ? <Skeleton width={42} height={34} />
                        : <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[styles.count, { color: colors.foreground }]}>{count ?? '—'}</Text>}
                    </View>
                    <Text style={[styles.statLabel, { color: colors.textSecondary }]}>{stageLabel}</Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>

        {(!signedIn || unavailable || stale) && (
          <View style={styles.notice}>
            <Text accessibilityRole="alert" style={{ color: colors.textSecondary }}>
              {!signedIn ? 'Sign in to view your plan.' : unavailable ? t('myPlan.loadError') : t('myPlan.stale')}
            </Text>
            {signedIn && <Pressable accessibilityRole="button" onPress={refresh} style={styles.touch}>
              <Text style={{ color: colors.accent, fontWeight: '500' }}>{t('myPlan.retry')}</Text>
            </Pressable>}
          </View>
        )}

        {deadlines > 0 && <Pressable accessibilityRole="button" accessibilityLabel={deadlineLabel}
          onPress={() => onSelect('deadlines')}
          style={[styles.deadline, { backgroundColor: palette.peach.background, borderColor: palette.peach.border }]}>
          <CalendarDays size={21} color={palette.peach.ink} />
          <Text style={[styles.deadlineLabel, { color: palette.peach.ink }]}>{deadlineLabel}</Text>
        </Pressable>}

        <View style={styles.row}>
          <Text accessibilityRole="header" style={[styles.heading, { color: colors.foreground }]}>Next steps</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="View all pursuing opportunities" style={styles.touch}
            onPress={() => router.push({ pathname: '/my-plan/stage/[stage]', params: { stage: 'pursuing' } })}>
            <Text style={{ color: colors.accent, fontWeight: '500' }}>View all</Text>
          </Pressable>
        </View>
        {loading && !pursuing ? <Skeleton height={100} borderRadius={16} /> :
          pursuing?.length ? pursuing.slice(0, 2).map(item => <JourneyCard key={item.journey.id} item={item} compact onContinue={() => openJourney(item)} />) :
          pursuing ? <StateView state={{ kind: 'empty', reason: 'firstRun' }} flow="applied" fill={false} sceneSize={100}
            title={t('myPlan.empty')} body={t('myPlan.empty_pursuing')} actionLabel={t('myPlan.explore')} onAction={() => router.push('/opportunities')} /> : null}

        {userId && <>
          <View style={styles.row}>
            <Text accessibilityRole="header" style={[styles.heading, { color: colors.foreground }]}>Your goals</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="View all goals" style={styles.touch}
              onPress={() => onSelect('goals')}>
              <Text style={{ color: colors.accent, fontWeight: '500' }}>View all</Text>
            </Pressable>
          </View>
          <PlanGoalPreview key={userId} userId={userId} onViewGoals={() => onSelect('goals')} />
        </>}
      </ScrollView>
    )}</PlanRefresh>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 18, gap: 10 },
  stats: { gap: 10 },
  statRow: { flexDirection: 'row', gap: 10 },
  stat: { minWidth: 0, minHeight: 116, borderRadius: 16, borderCurve: 'continuous', overflow: 'hidden', padding: 11, gap: 5, justifyContent: 'space-between' },
  countSlot: { minHeight: 44, justifyContent: 'center' },
  statLabel: { fontSize: 13, fontWeight: '500' },
  count: { fontSize: 40, lineHeight: 45, fontWeight: '500', letterSpacing: -0.8, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  heading: { fontSize: 19, fontWeight: '500' },
  touch: { minHeight: 44, justifyContent: 'center' },
  deadline: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 9, padding: 12, borderRadius: 14, borderWidth: 1 },
  deadlineLabel: { flex: 1, fontSize: 13, fontWeight: '500' },
  notice: { gap: 4, paddingHorizontal: 2 },
});
