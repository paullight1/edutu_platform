import React, { useCallback, useMemo, useState, useEffect, useRef } from 'react';
import {
    View,
    Text,
    FlatList,
    TouchableOpacity,
    StyleSheet
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
    Bell,
    BellRing,
    Target,
    Award,
    Users,
    AlertTriangle,
    Trash2,
    Calendar,
    Settings,
    Lock,
    Newspaper,
    ChevronRight,
    MessageCircle,
    CheckCircle2
} from 'lucide-react-native';
import { useAuth, useUser } from '@clerk/clerk-expo';
import { useFocusEffect, useRouter } from 'expo-router';
import { ScreenHeader } from '../../components/ui/ScreenHeader';
import { supabase } from '../../lib/supabase';
import { useNotifications } from '@edutu/core/src/hooks/useNotifications';
import { AppNotification } from '@edutu/core/src/types/notification';
import { useTheme } from '../../components/context/ThemeContext';
import { notificationService } from '../../lib/notifications';
import { BrandedLoader } from '../../components/ui/BrandedLoader';
import { useTranslation } from 'react-i18next';
import { EDUTU_BLOG_BASE_URL } from '../../lib/news';
import { StateView } from '../../components/state';
import { autoApplyNotificationRoute } from '../../lib/autoApplyNotification';

export default function NotificationsScreen() {
    const { t } = useTranslation('home');
    const { getToken } = useAuth();
    const { user } = useUser();
    const router = useRouter();
    const { isDark, colors } = useTheme();
    const [filter, setFilter] = useState<'all' | 'unread'>('all');

    const {
        notifications,
        unreadCount,
        isLoading,
        error,
        loadNotifications,
        refreshNotifications,
        markAsRead,
        deleteNotification
    } = useNotifications(supabase, user?.id || null, getToken);
    useFocusEffect(useCallback(() => {
        void refreshNotifications();
    }, [refreshNotifications]));

    // Track previous unread count for haptic feedback. A ref (not state):
    // it is only read/written inside the effect below, so re-rendering for it
    // was wasted work and tripped set-state-in-effect.
    const prevUnreadCountRef = useRef(0);

    // Trigger haptic when new notifications arrive
    useEffect(() => {
        const prevUnreadCount = prevUnreadCountRef.current;
        if (unreadCount > prevUnreadCount && prevUnreadCount > 0) {
            notificationService.notify({ haptic: 'medium' });
        }
        prevUnreadCountRef.current = unreadCount;
    }, [unreadCount]);

    const backgroundColor = colors.background;
    const textPrimary = colors.foreground;
    const textSecondary = isDark ? '#94A3B8' : '#64748B';
    const cardBg = isDark ? 'rgba(255,255,255,0.03)' : '#FFFFFF';
    const borderColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)';
    const shouldPromptForPassword = Boolean(
        user &&
        !user.passwordEnabled &&
        user.externalAccounts?.some(account => ['google', 'apple'].includes(String(account.provider)))
    );

    const filteredNotifications = useMemo(() => {
        const passwordPrompt: AppNotification[] = shouldPromptForPassword ? [{
            id: 'local-password-setup',
            kind: 'system',
            title: t('notifications.passwordPromptTitle'),
            body: t('notifications.passwordPromptBody'),
            severity: 'info',
            metadata: { actionRoute: '/profile/settings' },
            createdAt: new Date().toISOString(),
            readAt: null,
        }] : [];

        return filter === 'unread' ? notifications.filter(n => !n.readAt) : [...passwordPrompt, ...notifications];
    }, [notifications, filter, shouldPromptForPassword, t]);

    const getIcon = (kind: AppNotification['kind']) => {
        const size = 18;
        switch (kind) {
            case 'goal-reminder': return <Target size={size} color="#6366f1" />;
            case 'goal-weekly-digest': return <Calendar size={size} color="#4f46e5" />;
            case 'goal-progress': return <Award size={size} color="#10b981" />;
            case 'opportunity-highlight': return <Users size={size} color="#3b82f6" />;
            case 'opportunity-alert': return <BellRing size={size} color="#10b981" />;
            case 'community-message': return <MessageCircle size={size} color="#146EF5" />;
            case 'community-request': return <Users size={size} color="#8B5CF6" />;
            case 'application-status': return <CheckCircle2 size={size} color="#10B981" />;
            case 'admin-broadcast': return <AlertTriangle size={size} color="#f59e0b" />;
            case 'system': return <Lock size={size} color="#2563EB" />;
            default: return <Bell size={size} color="#94A3B8" />;
        }
    };

    const openNotification = (item: AppNotification) => {
        if (item.id === 'local-password-setup') {
            router.push('/profile/settings');
            return;
        }

        if (!item.readAt) void markAsRead(item.id);
        void notificationService.triggerHaptic('light');

        // Alert-style notifications deep-link to their target (opportunity
        // detail, saved searches) via metadata.url — same contract as push.
        const url = autoApplyNotificationRoute(item.metadata) ?? item.metadata?.url;
        if (typeof url === 'string' && url.startsWith('/')) {
            router.push(url as never);
        }
    };

    const handleDelete = async (id: string) => {
        await deleteNotification(id);
        await notificationService.triggerHaptic('medium');
    };

    const renderNotification = ({ item }: { item: AppNotification }) => {
        const isPasswordPrompt = item.id === 'local-password-setup';
        const isUnread = !isPasswordPrompt && !item.readAt;
        const date = new Date(item.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

        return (
            <View style={[styles.notificationCard, { backgroundColor: cardBg, borderColor }]}>
                {isUnread && <View style={[styles.unreadIndicator, { backgroundColor: colors.accent }]} />}
                <TouchableOpacity accessibilityRole="button"
                    accessibilityLabel={[isUnread ? t('notifications.unreadLabel', { defaultValue: 'Unread' }) : null, item.title, item.body, isPasswordPrompt ? null : date].filter(Boolean).join('. ')}
                    onPress={() => openNotification(item)} style={styles.notificationTarget} activeOpacity={0.7}>
                    <View style={[styles.iconContainer, { backgroundColor: colors.muted }]}>{getIcon(item.kind)}</View>
                    <View style={styles.contentContainer}>
                        <Text style={[styles.title, { color: textPrimary }]} numberOfLines={2}>{item.title}</Text>
                        <Text style={[styles.body, { color: textSecondary }]} numberOfLines={2}>{item.body}</Text>
                        {isPasswordPrompt ? (
                            <Text style={[styles.date, { color: colors.accent }]}>{t('notifications.setPassword')}</Text>
                        ) : (
                            <Text style={[styles.date, { color: textSecondary }]}>{date}</Text>
                        )}
                    </View>
                </TouchableOpacity>
                {!isPasswordPrompt && (
                    <TouchableOpacity accessibilityRole="button"
                        accessibilityLabel={t('notifications.delete', { title: item.title, defaultValue: 'Delete notification: {{title}}' })}
                        onPress={() => void handleDelete(item.id)} style={styles.deleteBtn}>
                        <Trash2 size={16} color={textSecondary} />
                    </TouchableOpacity>
                )}
            </View>
        );
    };

    return (
        <SafeAreaView style={{ flex: 1, backgroundColor }} edges={['top', 'left', 'right']}>
            <ScreenHeader flat
                title={t('notifications.title')}
                showBack
                right={
                    <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel={t('notifications.settings', { defaultValue: 'Notification settings' })}
                        onPress={() => router.push('/profile/settings')}
                        style={styles.settingsBtn}
                    >
                        <Settings size={20} color={textSecondary} />
                    </TouchableOpacity>
                }
            />

            <View style={styles.container}>
                {/* Filter Tabs */}
                <View style={[styles.filterContainer, { backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)' }]}>
                    <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityState={{ selected: filter === 'all' }}
                        onPress={() => setFilter('all')}
                        style={[styles.filterTab, filter === 'all' && { backgroundColor: colors.card }]}
                    >
                        <Text style={[styles.filterText, { color: filter === 'all' ? textPrimary : textSecondary }]}>
                            {t('notifications.filterAll')}
                        </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityState={{ selected: filter === 'unread' }}
                        onPress={() => setFilter('unread')}
                        style={[styles.filterTab, filter === 'unread' && { backgroundColor: colors.card }]}
                    >
                        <Text style={[styles.filterText, { color: filter === 'unread' ? textPrimary : textSecondary }]}>
                            {t('notifications.filterUnread', { count: unreadCount })}
                        </Text>
                    </TouchableOpacity>
                </View>

                {isLoading && notifications.length === 0 ? (
                    <View style={styles.loadingContainer}>
                        <BrandedLoader label={t('notifications.loading')} />
                    </View>
                ) : (
                    <FlatList
                        data={filteredNotifications}
                        keyExtractor={item => item.id}
                        renderItem={renderNotification}
                        showsVerticalScrollIndicator={false}
                        contentContainerStyle={styles.listContent}
                        refreshing={isLoading && notifications.length > 0}
                        onRefresh={loadNotifications}
                        ListFooterComponent={filter === 'all' && !error ? (
                            <TouchableOpacity accessibilityRole="link" style={styles.newsLink}
                                onPress={() => void WebBrowser.openBrowserAsync(EDUTU_BLOG_BASE_URL).catch(() => undefined)}>
                                <Newspaper size={17} color={textSecondary} />
                                <Text style={[styles.newsLinkText, { color: textPrimary }]}>
                                    {t('notifications.newsLink', { defaultValue: 'Edutu news and guides' })}
                                </Text>
                                <ChevronRight size={16} color={textSecondary} />
                            </TouchableOpacity>
                        ) : null}
                        ListEmptyComponent={error && !notifications.length ? (
                            <StateView state={{ kind: 'error', cause: 'network' }} fill={false}
                                title={t('notifications.loadError', { defaultValue: "Couldn't load notifications" })}
                                onRetry={loadNotifications} />
                        ) : (
                            <View style={styles.emptyState}>
                                <Bell size={48} color={textSecondary} />
                                <Text style={[styles.emptyTitle, { color: textPrimary }]}>{filter === 'unread' ? t('notifications.emptyUnread', { defaultValue: 'No unread notifications' }) : t('notifications.emptyTitle')}</Text>
                                <Text style={[styles.emptySubtitle, { color: textSecondary }]}>{t('notifications.emptySubtitle')}</Text>
                            </View>
                        )}
                    />
                )}
            </View>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        paddingHorizontal: 20,
    },
    settingsBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    filterContainer: {
        flexDirection: 'row',
        marginVertical: 16,
        padding: 4,
        borderRadius: 12,
    },
    filterTab: {
        flex: 1,
        minHeight: 44,
        justifyContent: 'center',
        paddingHorizontal: 16,
        borderRadius: 8,
        alignItems: 'center',
    },
    filterText: { fontSize: 13, fontWeight: '500' },
    loadingContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    listContent: {
        paddingBottom: 40,
    },
    notificationCard: { flexDirection: 'row', alignItems: 'center', marginBottom: 8, borderRadius: 13, borderWidth: 1 },
    notificationTarget: { flexDirection: 'row', flex: 1, padding: 12, alignItems: 'flex-start' },
    unreadIndicator: { position: 'absolute', left: 0, top: 12, bottom: 12, width: 3, borderRadius: 2 },
    iconContainer: { width: 32, height: 32, borderRadius: 9, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
    contentContainer: { flex: 1, gap: 4 },
    title: { fontSize: 14, lineHeight: 19, fontWeight: '500' },
    date: { fontSize: 11, fontWeight: '500' },
    body: { fontSize: 13, lineHeight: 18 },
    deleteBtn: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    emptyState: { alignItems: 'center', justifyContent: 'center', paddingVertical: 48 },
    newsLink: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 12 },
    newsLinkText: { fontSize: 13, fontWeight: '500', flex: 1 },
    emptyTitle: {
        fontSize: 18,
        fontWeight: '500',
        marginTop: 16,
    },
    emptySubtitle: {
        fontSize: 14,
        marginTop: 8,
    },
});
