import React, { useEffect, useMemo, useState } from 'react';
import {
    PanResponder,
    View,
    Text,
    ScrollView,
    StyleSheet,
    Dimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
    X,
    Bookmark,
    CheckCircle2,
    Clock,
    CalendarDays,
    Wallet,
    SearchCheck,
    Newspaper,
    HelpCircle,
} from 'lucide-react-native';
import { AnimatedPressable } from './AnimatedPressable';
import { controlMotion } from '../../lib/visualTokens';
import { EdutuLogo } from '../branding/EdutuLogo';
import { shouldCloseFeatureMenuOnSwipe } from './featureMenuGesture';

type FeatureItem = {
    key: string;
    label: string;
    route: string;
    Icon: typeof Bookmark;
};

const { width: SCREEN_WIDTH } = Dimensions.get('window');
// The foreground page moves by this amount, revealing the fixed menu beneath.
export const FEATURE_MENU_WIDTH = Math.min(Math.round(SCREEN_WIDTH * 0.84), 420);

/**
 * Fixed left-side underlay menu. The app page animates right above it,
 * revealing the background layer without floating the menu over content.
 */
export function FeatureMenu({
    visible,
    onClose,
    colors,
    reducedMotion = false,
}: {
    visible: boolean;
    onClose: () => void;
    colors: any;
    reducedMotion?: boolean;
}) {
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { t } = useTranslation('home');

    const textPrimary = colors.foreground;
    const textSecondary = colors.textSecondary;
    const exitDuration = reducedMotion ? 0 : controlMotion.menuExit;

    const swipeResponder = useMemo(() => {
        const shouldSetSwipeResponder = (_event: unknown, gesture: { dx: number; dy: number }) => (
            visible
            && gesture.dx < -14
            && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.25
        );

        return PanResponder.create({
            // Capture horizontal gestures before the inner ScrollView can claim
            // them, while leaving vertical scrolling untouched.
            onMoveShouldSetPanResponderCapture: shouldSetSwipeResponder,
            onMoveShouldSetPanResponder: shouldSetSwipeResponder,
            onPanResponderRelease: (_event, gesture) => {
                if (shouldCloseFeatureMenuOnSwipe(gesture)) {
                    onClose();
                }
            },
        });
    }, [onClose, visible]);

    // Keep the underlay mounted while the foreground page completes its return
    // animation, otherwise the menu would blink away before the page covers it.
    const [rendered, setRendered] = useState(visible);

    // Mount the drawer as soon as `visible` flips true — adjust-during-render
    // (React's documented alternative to a state-setting effect). Unmounting
    // stays async: it happens when the exit animation finishes.
    const [prevVisible, setPrevVisible] = useState(visible);
    if (prevVisible !== visible) {
        setPrevVisible(visible);
        if (visible) setRendered(true);
    }

    useEffect(() => {
        if (visible) return;
        const timeout = setTimeout(() => setRendered(false), exitDuration);
        return () => clearTimeout(timeout);
    }, [visible, exitDuration]);

    const items: FeatureItem[] = [
        { key: 'saved', label: t('menu.saved', { defaultValue: 'Saved' }), route: '/saved', Icon: Bookmark },
        { key: 'applied', label: t('menu.applied', { defaultValue: 'Applications' }), route: '/applied', Icon: CheckCircle2 },
        { key: 'deadlines', label: t('menu.deadlines', { defaultValue: 'Deadlines' }), route: '/deadlines', Icon: Clock },
        { key: 'events', label: t('menu.events', { defaultValue: 'Events' }), route: '/events', Icon: CalendarDays },
        { key: 'savedSearches', label: t('menu.savedSearches', { defaultValue: 'Alerts' }), route: '/saved-searches', Icon: SearchCheck },
        { key: 'news', label: t('menu.news', { defaultValue: 'News' }), route: '/notifications', Icon: Newspaper },
        { key: 'wallet', label: t('menu.wallet', { defaultValue: 'Wallet' }), route: '/wallet', Icon: Wallet },
        { key: 'help', label: t('menu.help', { defaultValue: 'Help & support' }), route: '/help', Icon: HelpCircle },
    ];

    const openFeature = (route: string) => {
        onClose();
        // Let the page cover the underlay before navigating.
        setTimeout(() => router.push(route as never), exitDuration);
    };

    if (!rendered) return null;

    return (
        <View
            testID="feature-menu-underlay"
            {...swipeResponder.panHandlers}
            accessibilityViewIsModal={visible}
            importantForAccessibility={visible ? 'yes' : 'no-hide-descendants'}
            pointerEvents={visible ? 'auto' : 'none'}
            style={[
                styles.drawer,
                {
                    width: FEATURE_MENU_WIDTH,
                    backgroundColor: colors.background,
                    paddingTop: insets.top + 8,
                    borderColor: colors.border,
                },
            ]}
        >
                <View style={styles.sheetHeader}>
                    <View style={styles.sheetBrand}>
                        <EdutuLogo size={30} frameless />
                        <Text style={[styles.sheetTitle, { color: textPrimary }]}>
                            {t('menu.title', { defaultValue: 'Explore Edutu' })}
                        </Text>
                    </View>
                    <AnimatedPressable
                        onPress={onClose}
                        focusColor={colors.accent}
                        accessibilityRole="button"
                        accessibilityLabel={t('menu.close', { defaultValue: 'Close menu' })}
                        style={styles.closeBtn}
                    >
                        <X size={20} color={textSecondary} />
                    </AnimatedPressable>
                </View>

                <ScrollView
                    showsVerticalScrollIndicator={false}
                    contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
                >
                    {items.map(({ key, label, route, Icon }) => (
                        <AnimatedPressable
                            key={key}
                            onPress={() => openFeature(route)}
                            accessibilityRole="button"
                            accessibilityLabel={label}
                            focusColor={colors.accent}
                            style={styles.item}
                        >
                            <Icon size={19} color={textSecondary} />
                            <Text style={[styles.itemLabel, { color: textPrimary }]}>{label}</Text>
                        </AnimatedPressable>
                    ))}
                </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    drawer: {
        position: 'absolute',
        left: 0,
        top: 0,
        bottom: 0,
        borderRightWidth: 1,
    },
    sheetHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 20,
        paddingBottom: 12,
    },
    sheetBrand: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    sheetTitle: {
        fontSize: 18,
        fontWeight: '500',
    },
    closeBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        alignItems: 'center',
        justifyContent: 'center',
    },
    list: {
        paddingHorizontal: 20,
        gap: 10,
    },
    item: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 44,
        gap: 12,
        padding: 10,
    },
    itemLabel: {
        fontSize: 14,
        fontWeight: '500',
    },
});
