import { deadlineDayKey, groupPlanDeadlines } from '../../lib/deadlinePresentation';
import { DeadlineMonthGrid } from '../../components/opportunity-path/DeadlineMonthGrid';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { PlanRefresh } from '../../components/opportunity-path/PlanRefresh';
import { View, Text, FlatList, Pressable, TouchableOpacity, StyleSheet } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Bookmark, CheckCircle, ChevronRight } from "lucide-react-native";
import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { useTheme } from "../../components/context/ThemeContext";
import { supabase } from "../../lib/supabase";
import { useAuth, useUser } from "@clerk/clerk-expo";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { StateView, useScreenState } from "../../components/state";
import { BrandedLoader } from "../../components/ui/BrandedLoader";
import { DeadlineItem, fetchOpportunityDeadlines } from "../../packages/core/src/services/deadlines";
import { useTranslation } from "react-i18next";
import { readBoundedCache, writeBoundedCache } from '../../packages/core/src/services/boundedCache';

const DeadlineSection = ({
    title,
    data,
    isDark,
    colors,
    router
}: {
    title: string;
    data: DeadlineItem[];
    isDark: boolean;
    colors: any;
    router: any;
}) => {
    const { t } = useTranslation('home');
    if (data.length === 0) return null;

    return (
        <View style={styles.section}>
            <View style={styles.sectionHeader}>
                <Text style={[styles.sectionTitle, { color: colors.foreground }]}>{title}</Text>
                <View style={[styles.sectionBadge, { backgroundColor: colors.accent }]}>
                    <Text style={styles.sectionBadgeText}>{data.length}</Text>
                </View>
            </View>

            {data.map((item) => (
                <TouchableOpacity
                    key={item.id}
                    accessibilityRole="button" accessibilityLabel={item.title}
                    style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
                    onPress={() => router.push(`/opportunities/${item.opportunityId}`)}
                    activeOpacity={0.7}
                >
                    <View style={styles.cardHeader}>
                        <View style={styles.cardLeft}>
                            <Text style={[styles.cardTitle, { color: colors.foreground }]} numberOfLines={2}>
                                {item.title}
                            </Text>
                            {!!item.organization && item.organization !== 'Unknown' && (
                                <Text style={[styles.cardOrg, { color: colors.textSecondary }]}>{item.organization}</Text>
                            )}
                        </View>
                        <View style={[
                            styles.deadlineBadge,
                            {
                                backgroundColor: item.daysRemaining <= 3
                                    ? 'rgba(239, 68, 68, 0.15)'
                                    : item.daysRemaining <= 7
                                        ? 'rgba(245, 158, 11, 0.15)'
                                        : 'rgba(16, 185, 129, 0.15)'
                            }
                        ]}>
                            <Text style={[
                                styles.deadlineText,
                                {
                                    color: item.daysRemaining <= 3
                                        ? '#EF4444'
                                        : item.daysRemaining <= 7
                                            ? '#F59E0B'
                                            : '#10B981'
                                }
                            ]}>
                                {item.daysRemaining < 0 ? t('deadlines.pastDue') : item.daysRemaining === 0 ? t('deadlines.today', { defaultValue: 'Today' }) : t('deadlines.daysLeft', { count: item.daysRemaining })}
                            </Text>
                        </View>
                    </View>

                    <View style={[styles.cardFooter, { borderTopColor: colors.border }]}>
                        <View style={styles.typeBadge}>
                            {item.type === 'applied' ? (
                                <>
                                    <CheckCircle size={14} color={colors.accent} />
                                    <Text style={[styles.typeText, { color: colors.textSecondary }]}>{t('deadlines.applied')}</Text>
                                </>
                            ) : (
                                <>
                                    <Bookmark size={14} color={colors.accent} />
                                    <Text style={[styles.typeText, { color: colors.textSecondary }]}>{t('deadlines.bookmarked')}</Text>
                                </>
                            )}
                        </View>
                        <ChevronRight size={16} color={isDark ? '#64748B' : '#94A3B8'} />
                    </View>
                </TouchableOpacity>
            ))}
        </View>
    );
};

export default function DeadlinesScreen() {
  const { planNav } = useLocalSearchParams<{ planNav?: string }>();
  if (planNav === '1') {
    return <Redirect href={{ pathname: '/my-plan', params: { section: 'deadlines' } }} />;
  }
  return <DeadlinesPanel />;
}

export function DeadlinesPanel({ workspace = false }: { workspace?: boolean }) {
    const { t } = useTranslation('home');
    const { isDark, colors } = useTheme();
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const { user, isLoaded } = useUser();
    const { getToken } = useAuth();

    const userId = user?.id;
    const [snapshot, setSnapshot] = useState<{ userId: string; items: DeadlineItem[] } | null>(null);
    const deadlines = useMemo(() => snapshot && snapshot.userId === userId ? snapshot.items : [], [snapshot, userId]);
    const [rawLoading, setLoading] = useState(true);
    // Clerk finished loading with no user — nothing will ever load, so derive
    // the spinner off instead of synchronously flipping it in the effect.
    // While Clerk is still resolving, keep the spinner up.
    const loading = userId ? (rawLoading || (snapshot !== null && snapshot.userId !== userId)) && !deadlines.length : !isLoaded;
    const [refreshing, setRefreshing] = useState(false);
    const [loadError, setLoadError] = useState(false);

    const loadId = useRef(0);
    const getTokenRef = useRef(getToken);
    useEffect(() => { getTokenRef.current = getToken; }, [getToken]);
    const fetchDeadlines = useCallback(() => {
        if (!userId) return Promise.resolve();
        const requestId = ++loadId.current;
        const cacheKey = `edutu:deadline-agenda:v1:${userId}`;
        let fresh = false;
        void readBoundedCache<DeadlineItem[]>(cacheKey).then(cached => {
            if (Array.isArray(cached) && !fresh && requestId === loadId.current) {
                setSnapshot(previous => previous?.userId === userId ? previous : { userId, items: cached });
            }
        });
        let timeout: ReturnType<typeof setTimeout>;
        return Promise.race([
            fetchOpportunityDeadlines(supabase, userId, () => getTokenRef.current()),
            new Promise<never>((_, reject) => {
                timeout = setTimeout(() => reject(new Error('deadlines fetch timed out')), 15000);
            }),
        ])
            .then((result) => {
                if (requestId !== loadId.current) return;
                fresh = true;
                setSnapshot({ userId, items: result });
                setLoadError(false);
                void writeBoundedCache(cacheKey, result.slice(0, 120), 3_600_000);
            })
            .catch((error) => {
                if (requestId !== loadId.current) return;
                console.error('Error fetching deadlines:', error);
                setSnapshot(previous => previous?.userId === userId ? previous : { userId, items: [] });
                setLoadError(true);
            })
            .finally(() => {
                clearTimeout(timeout);
                if (requestId !== loadId.current) return;
                setLoading(false);
                setRefreshing(false);
            });
    }, [userId]);

    // Event-handler retry: re-raise the loader and clear the error banner
    // before refetching (setState in an event handler is fine).
    const retryDeadlines = useCallback(() => {
        setLoading(true);
        setLoadError(false);
        return fetchDeadlines();
    }, [fetchDeadlines]);

    useEffect(() => {
        fetchDeadlines();
        return () => { loadId.current += 1; };
    }, [fetchDeadlines]);

    // Clock snapshot from mount: render (incl. useMemo) must stay pure, and
    // day-granularity grouping doesn't need a live clock — the screen
    // remounts on every visit.
    const [now, setNow] = useState(() => Date.now());

    const groupedDeadlines = useMemo(() => groupPlanDeadlines(deadlines, now), [deadlines, now]);
    const calendarItems = useMemo(() => Object.values(groupedDeadlines).flat(), [groupedDeadlines]);
    const [calendar, setCalendar] = useState(false);
    const [selectedDay, setSelectedDay] = useState(() => new Date());
    const selectedItems = useMemo(() => calendarItems.filter(item =>
        deadlineDayKey(item.deadline) === deadlineDayKey(selectedDay)), [calendarItems, selectedDay]);

    const onRefresh = useCallback(() => {
        if (!user) return;
        setRefreshing(true);
        setNow(Date.now());
        if (!workspace) setLoading(true);
        setLoadError(false);
        fetchDeadlines();
    }, [user, fetchDeadlines, workspace]);

    // `loadError` is a boolean flag rather than the caught value, so the cause
    // resolves to `server`. Threading the real error through fetchDeadlines is
    // follow-on work; this plan does not change data layers.
    const screenState = useScreenState({
        data: deadlines,
        error: loadError ? new Error('Unable to load deadlines.') : undefined,
    });

    if (loading) {
        return (
            <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={workspace ? [] : ['top', 'left', 'right']}>
                {!workspace && <ScreenHeader flat title={t('deadlines.title')} showBack />}
                <View style={styles.loadingContainer}>
                    <BrandedLoader label={t('deadlines.loading')} />
                </View>
            </SafeAreaView>
        );
    }

    const totalDeadlines = Object.values(groupedDeadlines).reduce((total, group) => total + group.length, 0);
    const urgentCount = groupedDeadlines.thisWeek.length + groupedDeadlines.nextWeek.length;

    return (
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={workspace ? [] : ['top', 'left', 'right']}>
            {!workspace && <ScreenHeader flat
                title={t('deadlines.title')}
                showBack
                subtitle={t('deadlines.subtitle', { total: totalDeadlines, urgent: urgentCount })}
            />}

            <PlanRefresh workspace={workspace} refreshing={refreshing} onRefresh={onRefresh} color={colors.accent}>{(scrollProps) => (
            <FlatList {...scrollProps}
                data={[]}
                renderItem={() => null}
                ListHeaderComponent={
                    <>
                        {loadError && totalDeadlines === 0 ? (
                            <StateView
                                state={screenState}
                                flow="applied"
                                fill={false}
                                title={t('deadlines.errorTitle', { defaultValue: "Couldn't load deadlines" })}
                                body={t('deadlines.errorDescription', { defaultValue: 'Check your connection and try again.' })}
                                actionLabel={t('deadlines.retry', { defaultValue: 'Retry' })}
                                onRetry={() => void retryDeadlines()}
                            />
                        ) : totalDeadlines === 0 ? (
                            <StateView
                                state={{ kind: 'empty', reason: 'firstRun' }}
                                flow="applied"
                                fill={false}
                                title={t('deadlines.emptyTitle')}
                                body={t('deadlines.emptyDescription')}
                                actionLabel={t('deadlines.browseOpportunities')}
                                onAction={() => router.push('/opportunities')}
                            />
                        ) : (
                            <>
                                <View style={{ flexDirection: 'row', gap: 8, marginHorizontal: 20, marginTop: 8, marginBottom: 12 }}>
                                    {[false, true].map(mode => (
                                        <Pressable key={String(mode)} accessibilityRole="button"
                                            accessibilityState={{ selected: calendar === mode }} onPress={() => setCalendar(mode)}
                                            style={{ paddingHorizontal: 14, minHeight: 44, justifyContent: 'center', borderRadius: 10,
                                                backgroundColor: colors.card, borderWidth: 1, borderColor: calendar === mode ? colors.accent : colors.border }}>
                                            <Text style={{ color: calendar === mode ? colors.accent : colors.foreground, fontWeight: '500' }}>
                                                {mode ? t('deadlines.monthView', { defaultValue: 'Calendar' }) : t('deadlines.agendaView', { defaultValue: 'Agenda' })}
                                            </Text>
                                        </Pressable>
                                    ))}
                                </View>
                                {calendar ? (
                                    <>
                                        <DeadlineMonthGrid month={selectedDay} selected={selectedDay} items={calendarItems}
                                            onSelect={setSelectedDay} onMonthChange={delta => setSelectedDay(day =>
                                                new Date(day.getFullYear(), day.getMonth() + delta, 1))} />
                                        {selectedItems.length ? (
                                            <DeadlineSection title={selectedDay.toLocaleDateString()} data={selectedItems}
                                                isDark={isDark} colors={colors} router={router} />
                                        ) : (
                                            <Text style={{ color: colors.textSecondary, paddingHorizontal: 20, paddingVertical: 12 }}>
                                                {t('deadlines.noItemsOnDay', { defaultValue: 'No deadlines on this day.' })}
                                            </Text>
                                        )}
                                    </>
                                ) : (
                                    <>
                                        <DeadlineSection
                                            title={t('deadlines.thisWeek')}
                                            data={groupedDeadlines.thisWeek}
                                            isDark={isDark}
                                            colors={colors}
                                            router={router}
                                        />
                                        <DeadlineSection
                                            title={t('deadlines.nextWeek')}
                                            data={groupedDeadlines.nextWeek}
                                            isDark={isDark}
                                            colors={colors}
                                            router={router}
                                        />
                                        <DeadlineSection
                                            title={t('deadlines.thisMonth')}
                                            data={groupedDeadlines.thisMonth}
                                            isDark={isDark}
                                            colors={colors}
                                            router={router}
                                        />
                                        <DeadlineSection
                                            title={t('deadlines.later')}
                                            data={groupedDeadlines.later}
                                            isDark={isDark}
                                            colors={colors}
                                            router={router}
                                        />
                                        <DeadlineSection title={t('deadlines.pastDue')} data={groupedDeadlines.pastDue} isDark={isDark} colors={colors} router={router} />
                                    </>
                                )}
                            </>
                        )}
                    </>
                }
                contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + (workspace ? 120 : 24) }]}
                showsVerticalScrollIndicator={false}
            />
            )}</PlanRefresh>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    listContent: {
    },
    loadingContainer: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    loadingText: {
        marginTop: 12,
        fontSize: 14,
    },
    section: {
        marginBottom: 24,
        paddingHorizontal: 20,
    },
    sectionHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 12,
    },
    sectionTitle: {
        fontSize: 16,
        fontWeight: '500',
    },
    sectionBadge: {
        marginLeft: 8,
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 12,
    },
    sectionBadgeText: {
        color: '#FFFFFF',
        fontSize: 12,
        fontWeight: '500',
    },
    card: {
        borderRadius: 24,
        borderCurve: "continuous",
        padding: 20,
        borderWidth: 1,
        marginBottom: 12,
    },
    cardHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        marginBottom: 12,
    },
    cardLeft: {
        flex: 1,
        marginRight: 12,
    },
    cardTitle: {
        fontSize: 17,
        fontWeight: '500',
        lineHeight: 23,
    },
    cardOrg: {
        fontSize: 13,
        marginTop: 4,
    },
    deadlineBadge: {
        alignSelf: 'flex-start', maxWidth: '35%',
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 12,
    },
    deadlineText: {
        fontSize: 12,
        fontWeight: '500',
    },
    cardFooter: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: 12,
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    typeBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    typeText: {
        fontSize: 12,
        fontWeight: '500',
        color: '#64748B',
    },
    errorState: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 80,
        paddingHorizontal: 40,
        gap: 4,
    },
    emptyState: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 80,
        paddingHorizontal: 40,
    },
    emptyIconWrap: {
        width: 88,
        height: 88,
        borderRadius: 44,
        alignItems: 'center',
        justifyContent: 'center',
    },
    emptyTitle: {
        fontSize: 20,
        fontWeight: '500',
        marginTop: 20,
        marginBottom: 8,
    },
    emptyDesc: {
        fontSize: 14,
        textAlign: 'center',
        marginBottom: 24,
        lineHeight: 20,
    },
    emptyBtn: {
        paddingHorizontal: 24,
        paddingVertical: 12,
        borderRadius: 12,
    },
    emptyBtnText: {
        color: '#FFFFFF',
        fontSize: 14,
        fontWeight: '500',
    },
});
