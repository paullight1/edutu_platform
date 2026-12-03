import { SearchField } from '../../../../components/ui/SearchField';
import { useRef, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useAuth } from '@clerk/clerk-expo';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../../components/context/ThemeContext';
import JourneyCard from '../../../../components/opportunity-path/JourneyCard';
import { PLAN_PAGE_SIZE, PLAN_STAGES, planPalette } from '../../../../components/opportunity-path/planPresentation';
import { StateView } from '../../../../components/state';
import { Skeleton } from '../../../../components/ui/Skeleton';
import { usePlanJourneys } from '../../../../hooks/usePlanJourneys';
import { getDeadlineBadge } from '@edutu/core/src/utils/deadline';
import type { OpportunityJourneyView, OpportunityPublicStage } from '@edutu/core/src/types/opportunityJourney';

const EMPTY_TITLES: Record<OpportunityPublicStage, string> = {
  pursuing: 'No active pursuits yet',
  discover: 'Your shortlist is empty',
  applied: 'No applications yet',
  outcome: 'No closed opportunities yet',
};

export default function PlanStageScreen() {
  const { stage: parameter } = useLocalSearchParams<{ stage: string }>();
  const value = Array.isArray(parameter) ? parameter[0] : parameter;
  const stage = PLAN_STAGES.find(item => item.key === value);
  const { userId } = useAuth();
  const router = useRouter();
  if (!stage) return <StateView state={{ kind: 'error', cause: 'server' }} flow="applied"
    title="This plan list is unavailable" body="Return to My Plan and choose a status." actionLabel="My Plan" onAction={() => router.replace('/my-plan')} />;
  return <PlanStageContent key={`${userId}:${stage.key}`} stage={stage.key} />;
}

function PlanStageContent({ stage }: { stage: OpportunityPublicStage }) {
  const { colors, isDark } = useTheme();
  const { t } = useTranslation('home');
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { reads, loading, signedIn, refresh } = usePlanJourneys([stage]);
  const [search, setSearch] = useState('');
  const [dueSoon, setDueSoon] = useState(false);
  const [requestedPage, setPage] = useState(1);
  const list = useRef<FlatList<OpportunityJourneyView>>(null);
  const config = PLAN_STAGES.find(item => item.key === stage)!;
  const swatch = planPalette(isDark)[config.tone];
  const read = reads[stage];
  const entries = read?.data ?? [];
  const isDueSoon = (item: OpportunityJourneyView) => {
    const deadline = getDeadlineBadge(typeof item.opportunity.deadline === 'string' ? item.opportunity.deadline : null);
    return deadline.daysLeft !== null && deadline.daysLeft >= 0 && deadline.daysLeft <= 7;
  };
  const query = search.trim().toLocaleLowerCase();
  const filtered = entries.filter(item => (!dueSoon || isDueSoon(item)) &&
    (!query || [item.opportunity.title, item.opportunity.organization, item.journey.state.replaceAll('_', ' ')].some(value =>
      typeof value === 'string' && value.toLocaleLowerCase().includes(query))));
  const totalPages = Math.max(1, Math.ceil(filtered.length / PLAN_PAGE_SIZE));
  const page = Math.min(requestedPage, totalPages);
  const first = (page - 1) * PLAN_PAGE_SIZE;
  const visible = filtered.slice(first, first + PLAN_PAGE_SIZE);
  const unavailable = !loading && !read?.data;
  const hasFilters = Boolean(query || dueSoon);
  const showResultRange = !loading && !unavailable && filtered.length > 0 && (hasFilters || totalPages > 1);
  const showControls = entries.length > 0 || hasFilters;
  const returnToPlan = stage === 'applied' || stage === 'outcome';
  const changePage = (next: number) => {
    setPage(next);
    list.current?.scrollToOffset({ offset: 0, animated: false });
  };
  const back = () => router.canGoBack() ? router.back() : router.replace('/my-plan');

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { paddingTop: insets.top + 6, backgroundColor: swatch.background }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to My Plan" style={styles.iconButton} onPress={back}>
          <ChevronLeft size={24} color={colors.foreground} />
        </Pressable>
        <View style={styles.headingText}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.foreground }]}>{t(`myPlan.stages.${stage}`, { defaultValue: config.label })}</Text>
          {read?.data && <Text style={[styles.countText, { color: swatch.ink }]}>{entries.length}</Text>}
        </View>
      </View>
      <FlatList ref={list} data={visible} keyExtractor={item => item.journey.id}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
        refreshControl={<RefreshControl refreshing={loading && entries.length > 0} onRefresh={refresh} tintColor={colors.accent} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={<>
          {showControls && <View style={styles.controls}>
            <SearchField accessibilityLabel="Search this plan list" placeholder="Search opportunities"
              value={search} onChangeText={value => { setSearch(value); changePage(1); }}
              onClear={search ? () => { setSearch(''); changePage(1); } : undefined} />
            {stage !== 'outcome' && entries.length > 0 && <View style={styles.filters}>
              {[false, true].map(value => <Pressable key={String(value)} accessibilityRole="button" accessibilityState={{ selected: dueSoon === value }}
                onPress={() => { setDueSoon(value); changePage(1); }}
                style={[styles.filter, { borderColor: colors.border, backgroundColor: dueSoon === value ? colors.muted : colors.card }]}>
                <Text style={[styles.filterText, { color: dueSoon === value ? colors.foreground : colors.textSecondary }]}>
                  {value ? `Due in 7 days · ${entries.filter(isDueSoon).length}` : `All · ${entries.length}`}
                </Text>
              </Pressable>)}
            </View>}
          </View>}
          {unavailable || read?.isStale || showResultRange ? <View style={styles.listHeading}>
            {unavailable || read?.isStale ? <View>
              <Text accessibilityRole="alert" style={{ color: colors.textSecondary }}>{!signedIn ? 'Sign in to view your plan.' : unavailable ? t('myPlan.loadError') : t('myPlan.stale')}</Text>
              <Pressable accessibilityRole="button" style={styles.retry} onPress={refresh}><Text style={{ color: colors.accent }}>{t('myPlan.retry')}</Text></Pressable>
            </View> : null}
            {showResultRange && <Text accessibilityLiveRegion="polite" style={{ color: colors.textSecondary, fontSize: 13 }}>
              {totalPages > 1 ? `Showing ${first + 1}–${Math.min(first + PLAN_PAGE_SIZE, filtered.length)} of ${filtered.length}` : t('myPlan.matchCount', { count: filtered.length, defaultValue_one: '{{count}} match', defaultValue_other: '{{count}} matches' })}
            </Text>}
          </View> : null}
        </>}
        renderItem={({ item }) => <JourneyCard item={item} onContinue={() => router.push({ pathname: '/my-plan/[id]', params: { id: item.journey.id } })} />}
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        ListEmptyComponent={loading ? <Skeleton height={126} borderRadius={16} /> : !unavailable ? (
          <StateView state={{ kind: 'empty', reason: 'firstRun' }} flow="applied" fill={false} sceneSize={100}
            title={hasFilters ? 'No opportunities match' : t(`myPlan.stageEmptyTitle.${stage}`, { defaultValue: EMPTY_TITLES[stage] })}
            body={hasFilters ? 'Try another search or clear your filters.' : t(`myPlan.empty_${stage}`)}
            actionLabel={hasFilters ? 'Clear filters' : returnToPlan ? t('myPlan.title') : t('myPlan.explore')}
            onAction={() => {
              if (hasFilters) { setSearch(''); setDueSoon(false); changePage(1); }
              else if (returnToPlan) back();
              else router.push('/opportunities');
            }} />
        ) : null}
        ListFooterComponent={totalPages > 1 ? <View style={styles.footer}>
          <View style={[styles.pagination, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Pressable accessibilityRole="button" accessibilityLabel="Previous page" accessibilityState={{ disabled: page === 1 }}
              disabled={page === 1} onPress={() => changePage(page - 1)} style={[styles.pageButton, { opacity: page === 1 ? 0.4 : 1 }]}>
              <ChevronLeft size={18} color={colors.foreground} />
            </Pressable>
            <Text accessibilityLiveRegion="polite" style={{ color: colors.foreground, fontWeight: '500' }}>Page {page} of {totalPages}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Next page" accessibilityState={{ disabled: page === totalPages }}
              disabled={page === totalPages} onPress={() => changePage(page + 1)} style={[styles.pageButton, { opacity: page === totalPages ? 0.4 : 1 }]}>
              <ChevronRight size={18} color={colors.foreground} />
            </Pressable>
          </View>
        </View> : null}
      />
    </View>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingBottom: 9, marginBottom: 14, gap: 8 },
  headingText: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  iconButton: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 26, fontWeight: '500', letterSpacing: -0.55, flexShrink: 1 },
  countText: { fontSize: 13, fontWeight: '500', fontVariant: ['tabular-nums'] },
  controls: { gap: 8, paddingBottom: 12 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  filter: { borderRadius: 13, paddingHorizontal: 13, minHeight: 44, justifyContent: 'center', borderWidth: 1 },
  filterText: { fontSize: 13, fontWeight: '500' },
  content: { paddingHorizontal: 18, flexGrow: 1 },
  listHeading: { paddingBottom: 9, gap: 6 },
  retry: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  footer: { paddingTop: 14, alignItems: 'center' },
  pagination: { flexDirection: 'row', gap: 12, alignItems: 'center', padding: 3, borderWidth: 1, borderRadius: 16 },
  pageButton: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
