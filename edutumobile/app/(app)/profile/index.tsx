import React, { useState, useEffect, useCallback } from 'react';
import {
    View,
    Text,
    ScrollView,
    TouchableOpacity,
    StyleSheet,
    Image,
    NativeSyntheticEvent,
    NativeScrollEvent,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
    Settings,
    LogOut,
    ChevronRight,
    FileText,
    Bell,
    LayoutGrid,
    Shield,
    HelpCircle,
    MessageCircle,
    User,
    Target,
    Crown,
    Users,
    Wrench,
    Megaphone,
    Tag,
    BadgeCheck,
    Gift,
    Map,
    BookmarkPlus,
} from 'lucide-react-native';
import { useUser, useAuth } from '@clerk/clerk-expo';
import { useFocusEffect, useRouter } from 'expo-router';
import { ScreenHeader } from "../../../components/ui/ScreenHeader";
import { useTheme } from "../../../components/context/ThemeContext";
import { supabase } from "../../../lib/supabase";
import { toSafeUUID } from "@edutu/core/src/utils/auth";
import { fetchProfile, fetchSupabaseProfile, getCachedProfileName, isPlaceholderProfileName, type BackendProfile } from '@edutu/core/src/services/profile';
import { setProfileFabHidden } from '../../../lib/navFabStore';
import { clearWidgetSuiteData } from '../../../lib/widgetSuiteSync';
import { usePromptProUpgrade } from '../../../lib/upsell';
import { useProStatus } from '@edutu/core/src/hooks/useProStatus';
import Constants from 'expo-constants';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { MoreFeatureHub } from '../../../components/more/MoreFeatureHub';

const MORE_QUICK_ACTIONS = [
    { id: 'roadmaps', title: 'home.quickActions.roadmaps', icon: Map, route: '/roadmaps' },
    { id: 'goals', title: 'home.quickActions.goals', icon: Target, route: '/goals' },
    { id: 'cv', title: 'home.quickActions.cvBuilder', icon: FileText, route: '/cv' },
    { id: 'saved', title: 'home.quickActions.saved', icon: BookmarkPlus, route: '/saved' },
];

function MoreQuickActions({ onNavigate }: { onNavigate: (route: string) => void }) {
    const { t } = useTranslation('home');
    const { colors } = useTheme();
    return (
        <View style={styles.quickActionsSection} testID="more-quick-actions">
            <Text accessibilityRole="header" style={[styles.groupTitle, { color: colors.foreground }]}>{t('home.quickActionsTitle')}</Text>
            <View style={styles.quickActionsGrid}>
                {MORE_QUICK_ACTIONS.map(({ id, title, icon: Icon, route }) => (
                    <TouchableOpacity key={id} accessibilityRole="button" onPress={() => onNavigate(route)}
                        activeOpacity={0.7} style={[styles.quickActionCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                        <Icon size={19} color={colors.accent} />
                        <Text style={[styles.quickActionTitle, { color: colors.foreground }]}>{t(title)}</Text>
                    </TouchableOpacity>
                ))}
            </View>
        </View>
    );
}

export default function ProfileScreen() {
    const { colors } = useTheme();
    const { user } = useUser();
    const { signOut, getToken } = useAuth();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { t } = useTranslation('profile');
    // Shared upsell (lib/upsell) — this row is already the pitch, so `direct`.
    const promptProUpgrade = usePromptProUpgrade();

    const textSecondary = colors.textSecondary;
    const appVersion = Constants.expoConfig?.version;
    // Set when the user skipped onboarding — we surface a resume card so they
    // can finish personalizing without being trapped in the onboarding flow.
    const profilePending = Boolean(user?.unsafeMetadata?.profilePending);
    const { isPro } = useProStatus(supabase, user?.id || null);
    // Canonical saved profile (backend row) — the header must reflect what the
    // user actually saved on the edit screen, not stale onboarding metadata.
    const [profileSnapshot, setProfileSnapshot] = useState<{ userId: string; data: BackendProfile } | null>(null);
    const savedProfile = profileSnapshot?.userId === user?.id ? profileSnapshot?.data : null;
    const isAdmin = savedProfile?.role === 'admin';
    const isApprovedMentor = savedProfile?.creatorStatus === 'approved' || savedProfile?.mentorStatus === 'approved';
    const getTokenRef = React.useRef(getToken);
    useEffect(() => { getTokenRef.current = getToken; }, [getToken]);
    const cachedProfileName = user?.id ? getCachedProfileName(user.id) : null;
    const displayProfileName = savedProfile?.fullName?.trim() || cachedProfileName ||
        (!isPlaceholderProfileName(user?.fullName) ? user?.fullName : null) || t('view.userFallback');
    const handleSignOut = async () => {
        await clearWidgetSuiteData().catch(() => undefined);
        await signOut();
    };

    // Refetch on every focus so returning from the edit screen shows the
    // values that were just saved (the screen stays mounted behind the stack).
    const userId = user?.id;
    useFocusEffect(
        useCallback(() => {
            let cancelled = false;
            const loadSavedProfile = async () => {
                if (!userId) return;
                const data =
                    await fetchProfile(getTokenRef.current) ??
                    await fetchSupabaseProfile(supabase, [userId, toSafeUUID(userId)]);
                if (data && !cancelled) setProfileSnapshot({ userId, data });
            };
            loadSavedProfile();
            return () => {
                cancelled = true;
            };
        }, [userId])
    );

    // The contextual nav circle shows Edit only while the profile header is in
    // view; once the card scrolls away the circle tucks itself out of the way.
    const fabHiddenRef = React.useRef(false);
    useFocusEffect(
        useCallback(() => {
            fabHiddenRef.current = false;
            setProfileFabHidden(false);
            return () => setProfileFabHidden(false);
        }, [])
    );
    const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
        // Hysteresis so the circle doesn't flicker around the threshold.
        const y = event.nativeEvent.contentOffset.y;
        const hidden = fabHiddenRef.current ? y > 200 : y > 280;
        if (hidden !== fabHiddenRef.current) {
            fabHiddenRef.current = hidden;
            setProfileFabHidden(hidden);
        }
    }, []);

    const menuGroups = [
        {
            title: t('view.menu.preferences'),
            items: [
                { id: 'application-profile', title: t('view.menu.applicationProfile', { defaultValue: 'Application profile' }), icon: FileText, route: '/profile/application' },
                { id: 'notifications', title: t('view.menu.notifications'), icon: Bell, route: '/notifications' },
                { id: 'settings', title: t('view.menu.settings'), icon: Settings, route: '/profile/settings' },
            ]
        },
        {
            title: t('view.menu.tools'),
            items: [
                ...(!isApprovedMentor ? [{
                    id: 'mentor-apply', title: t('view.becomeMentor', { defaultValue: 'Become a Mentor' }),
                    icon: Crown, route: '/mentor-apply',
                }] : []),
                { id: 'creator', title: t('view.menu.mentorStudio', { defaultValue: 'Mentor Studio' }), icon: LayoutGrid, route: '/creator-dashboard' },
                { id: 'referrals', title: t('view.menu.inviteFriends', { defaultValue: 'Invite friends' }), icon: Gift, route: '/referrals' },
            ]
        },
        {
            title: t('view.menu.support'),
            items: [
                { id: 'help', title: t('view.menu.helpSupport'), icon: HelpCircle, route: '/help' },
                { id: 'security', title: t('view.menu.privacy'), icon: Shield, route: '/privacy' },
            ]
        }
    ];

    const adminMenuItems = [
        { id: 'creator-apps', title: t('view.admin.creatorApplications'), icon: Users, route: '/admin/creator-applications' },
        { id: 'create-roadmap', title: t('view.admin.createRoadmap'), icon: Megaphone, route: '/admin/roadmap/create' },
        { id: 'testimonials', title: t('view.admin.testimonials'), icon: MessageCircle, route: '/admin/testimonials' },
        { id: 'premium-features', title: t('view.admin.premiumFeatures'), icon: Crown, route: '/admin/premium-features' },
        { id: 'pricing', title: t('view.admin.pricing'), icon: Tag, route: '/admin/pricing' },
        { id: 'app-control', title: t('view.admin.appControl'), icon: Shield, route: '/admin/app-control' },
    ];

    return (
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
            <ScreenHeader flat title={t('view.title')} alignLeading />
            <ScrollView
                style={styles.scrollView}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 112 }]}
                onScroll={handleScroll}
                scrollEventThrottle={32}
            >
                {/* One-line profile card — the full profile (identity, stats,
                    applied opportunities) lives on /profile/view. */}
                <TouchableOpacity
                    style={[styles.profileLineCard, { backgroundColor: colors.card, borderColor: colors.border }]}
                    accessibilityRole="button"
                    accessibilityHint={t('view.openProfile', { defaultValue: 'Opens your profile' })}
                    onPress={() => router.push('/profile/view')}
                    activeOpacity={0.7}
                >
                    {user?.imageUrl ? (
                        <Image source={{ uri: user.imageUrl }} style={styles.lineAvatar} />
                    ) : (
                        <View style={[styles.lineAvatarPlaceholder, { backgroundColor: colors.primary }]}>
                            <User size={22} color="#fff" />
                        </View>
                    )}
                    <View style={styles.lineInfo}>
                        <View style={styles.userNameRow}>
                            <Text style={[styles.lineName, { color: colors.foreground }]} numberOfLines={1}>
                                {displayProfileName}
                            </Text>
                            {isPro && (
                                <BadgeCheck
                                    size={16}
                                    color="#FFFFFF"
                                    fill="#3B82F6"
                                    accessibilityLabel={t('view.verified')}
                                />
                            )}
                        </View>
                        <Text style={[styles.lineSub, { color: textSecondary }]} numberOfLines={1}>
                            {savedProfile?.country || (user?.unsafeMetadata?.country as string) || user?.primaryEmailAddress?.emailAddress || ''}
                            {(savedProfile?.major || savedProfile?.school) ? ` · ${savedProfile?.major || savedProfile?.school}` : ''}
                        </Text>
                    </View>
                    <ChevronRight size={18} color={textSecondary} />
                </TouchableOpacity>

                {profilePending && (
                    <Animated.View entering={FadeInDown.duration(200)}>
                        <TouchableOpacity
                            style={[styles.completeProfileCard, { backgroundColor: colors.primary + '15', borderColor: colors.primary + '33' }]}
                            onPress={() => router.push('/onboarding')}
                            activeOpacity={0.85}
                        >
                            <View style={[styles.completeProfileIcon, { backgroundColor: colors.primary }]}>
                                <Target size={22} color="#fff" />
                            </View>
                            <View style={styles.completeProfileContent}>
                                <Text style={[styles.completeProfileTitle, { color: colors.foreground }]}>
                                    {t('view.completeProfile.title')}
                                </Text>
                                <Text style={[styles.completeProfileDesc, { color: textSecondary }]}>
                                    {t('view.completeProfile.desc')}
                                </Text>
                            </View>
                            <View style={[styles.completeProfilePill, { backgroundColor: colors.primary }]}>
                                <Text style={styles.completeProfilePillText}>{t('view.completeProfile.cta')}</Text>
                            </View>
                        </TouchableOpacity>
                    </Animated.View>
                )}

                <MoreQuickActions onNavigate={(route) => router.push(route as never)} />
                <MoreFeatureHub />

                {/* Menu Groups */}
                {menuGroups.map((group, groupIdx) => (
                    <View key={groupIdx} style={styles.menuGroup}>
                        <Text accessibilityRole="header" style={[styles.groupTitle, { color: colors.foreground }]}>
                            {group.title}
                        </Text>

                        <View style={[styles.menuCard, { borderColor: colors.border, backgroundColor: colors.card }]}>
                            {group.items.map((item, idx) => (
                                <TouchableOpacity
                                    key={item.id}
                                    accessibilityRole="button"
                                    accessibilityLabel={item.title}
                                    onPress={() => router.push(item.route as never)}
                                    activeOpacity={0.6}
                                    style={[
                                        styles.menuItem,
                                        idx < group.items.length - 1 && { borderBottomWidth: 1, borderBottomColor: colors.border }
                                    ]}
                                >
                                    <View style={styles.menuIcon}>
                                        <item.icon size={18} color={colors.accent} />
                                    </View>
                                    <Text style={[styles.menuTitle, { color: colors.foreground, flex: 1 }]}>{item.title}</Text>
                                    <ChevronRight size={16} color={textSecondary} />
                                </TouchableOpacity>
                            ))}
                        </View>
                    </View>
                ))}

                {/* Admin Section */}
                {isAdmin && (
                    <Animated.View entering={FadeInDown.duration(200)} style={styles.menuGroup}>
                        <View style={styles.adminHeader}>
                            <Wrench size={14} color="#3b82f6" />
                            <Text style={[styles.groupTitle, { color: '#3b82f6' }]}>
                                {t('view.admin.title')}
                            </Text>
                        </View>

                        <View style={[styles.menuCard, { borderColor: 'rgba(59,130,246,0.2)', backgroundColor: colors.card }]}>
                            {adminMenuItems.map((item, idx) => (
                                <TouchableOpacity
                                    key={item.id}
                                    accessibilityRole="button"
                                    accessibilityLabel={item.title}
                                    onPress={() => router.push(item.route as never)}
                                    activeOpacity={0.6}
                                    style={[
                                        styles.menuItem,
                                        idx < adminMenuItems.length - 1 && { borderBottomWidth: 1, borderBottomColor: colors.border }
                                    ]}
                                >
                                    <View style={styles.menuIcon}>
                                        <item.icon size={18} color={colors.accent} />
                                    </View>
                                    <Text style={[styles.menuTitle, { color: colors.foreground, flex: 1 }]}>{item.title}</Text>
                                    <ChevronRight size={16} color={textSecondary} />
                                </TouchableOpacity>
                            ))}
                        </View>
                    </Animated.View>
                )}

                {!isPro && (
                    <TouchableOpacity accessibilityRole="button" activeOpacity={0.7}
                        style={[styles.standaloneRow, { backgroundColor: colors.card, borderColor: colors.border }]}
                        onPress={() => promptProUpgrade({ direct: true })}>
                        <Crown size={18} color={colors.accent} />
                        <Text style={[styles.menuTitle, { color: colors.foreground, flex: 1 }]}>{t('view.upgrade.title')}</Text>
                        <ChevronRight size={16} color={textSecondary} />
                    </TouchableOpacity>
                )}

                <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => { void handleSignOut(); }}
                    activeOpacity={0.7}
                    style={[styles.logoutBtn, {
                        backgroundColor: 'rgba(239,68,68,0.1)',
                        borderColor: 'rgba(239,68,68,0.2)'
                    }]}
                >
                    <LogOut size={18} color="#ef4444" />
                    <Text style={styles.logoutText}>{t('view.logOut')}</Text>
                </TouchableOpacity>

                {appVersion && (
                    <Text style={[styles.footerText, { color: textSecondary }]}>{t('view.appVersion', { version: appVersion })}</Text>
                )}
            </ScrollView>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    scrollView: {
        flex: 1,
    },
    scrollContent: {
        paddingTop: 16,
        paddingHorizontal: 20,
    },
    profileLineCard: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderRadius: 16,
        borderWidth: 1,
        paddingHorizontal: 14,
        paddingVertical: 12,
        marginBottom: 16,
    },
    lineAvatar: {
        width: 44,
        height: 44,
        borderRadius: 22,
    },
    lineAvatarPlaceholder: {
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
    },
    lineInfo: {
        flex: 1,
    },
    lineName: {
        fontSize: 16,
        fontWeight: '500',
        flexShrink: 1,
    },
    lineSub: {
        fontSize: 12,
        marginTop: 2,
    },
    userNameRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    quickActionsSection: { marginBottom: 20 },
    quickActionsGrid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: '2%', rowGap: 7 },
    quickActionCard: {
        width: '49%', minHeight: 48, flexDirection: 'row', alignItems: 'center',
        gap: 9, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderRadius: 12,
    },
    quickActionTitle: { flex: 1, fontSize: 13, fontWeight: '500' },
    completeProfileCard: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: 16,
        borderRadius: 18,
        borderWidth: 1,
        marginBottom: 24,
        gap: 14,
    },
    completeProfileIcon: {
        width: 44,
        height: 44,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    completeProfileContent: {
        flex: 1,
    },
    completeProfileTitle: {
        fontSize: 15,
        fontWeight: '500',
        marginBottom: 2,
    },
    completeProfileDesc: {
        fontSize: 12,
        lineHeight: 17,
    },
    completeProfilePill: {
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 10,
    },
    completeProfilePillText: {
        color: '#fff',
        fontSize: 12,
        fontWeight: '500',
    },
    standaloneRow: {
        minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12,
        paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderRadius: 14,
    },
    menuGroup: {
        marginBottom: 24,
    },
    groupTitle: { fontSize: 14, fontWeight: '500', marginBottom: 8 },
    adminHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginBottom: 12,
    },
    menuCard: {
        borderRadius: 16,
        overflow: 'hidden',
        borderWidth: 1,
    },
    menuItem: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 52,
        paddingHorizontal: 14,
        paddingVertical: 8,
    },
    menuIcon: {
        width: 20,
        height: 24,
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 14,
    },
    menuTitle: {
        fontSize: 15,
        fontWeight: '500',
    },
    logoutBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        borderRadius: 16,
        borderWidth: 1,
        marginTop: 8,
    },
    logoutText: {
        color: '#ef4444',
        fontWeight: '500',
        fontSize: 15,
        marginLeft: 10,
    },
    footerText: { textAlign: 'center', marginTop: 16, fontSize: 12 },
});
