import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ExternalLink, Lock, Zap } from 'lucide-react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { visualTokens } from '../../lib/visualTokens';
import { useTheme } from '../context/ThemeContext';
import { AnimatedPressable } from '../ui/AnimatedPressable';

type StickyApplyBarProps = {
  visible: boolean;
  label: string;
  /**
   * Which action the label actually performs. The bar used to draw an
   * external-link glyph unconditionally, so "Apply with Edutu AI" — an
   * in-app route — promised to hand the user off to someone else's website.
   */
  kind: 'apply' | 'copilot' | 'closed';
  onPress: () => void;
};

/**
 * Compact action bar pinned to the bottom once the in-flow CTA scrolls away,
 * so "what do I do next" is never more than a thumb-move from anywhere on the
 * page. The floating bottom-nav pill is not rendered on this route (the
 * (app) layout classes `/opportunities/{id}` as a subpage), so the bar owns
 * the safe area outright — but it still pads for the home indicator.
 *
 * Deliberately ONE control. It carried a save button too, which made three
 * bookmark toggles for one boolean (header, footer, here) — and the header's
 * never scrolls away, so the extra copies bought nothing but ambiguity.
 */
export function StickyApplyBar({ visible, label, kind, onPress }: StickyApplyBarProps) {
  const { colors, reducedMotion } = useTheme();
  const insets = useSafeAreaInsets();

  if (!visible) return null;

  const closed = kind === 'closed';

  return (
    <Animated.View
      entering={reducedMotion ? undefined : FadeInDown.duration(200)}
      exiting={reducedMotion ? undefined : FadeOutDown.duration(140)}
      style={[styles.wrap, { paddingBottom: Math.max(insets.bottom, 12), backgroundColor: colors.background, borderTopColor: colors.border }]}
    >
      <View style={styles.row}>
        <AnimatedPressable
          onPress={onPress}
          focusColor={colors.foreground}
          disabled={closed}
          scaleTo={0.97}
          hapticFeedback="medium"
          accessibilityRole="button"
          accessibilityState={{ disabled: closed }}
          accessibilityLabel={label}
          style={[styles.primary, { backgroundColor: closed ? colors.muted : colors.accent }]}
        >
          <View style={styles.primaryInner}>
            {closed ? (
              <Lock size={17} color={closed ? colors.textSecondary : visualTokens.onImage} />
            ) : kind === 'copilot' ? (
              <Zap size={17} color={closed ? colors.textSecondary : visualTokens.onImage} />
            ) : (
              <ExternalLink size={17} color={closed ? colors.textSecondary : visualTokens.onImage} />
            )}
            <Text style={[styles.primaryText, { color: closed ? colors.textSecondary : visualTokens.onImage }]}>
              {label}
            </Text>
          </View>
        </AnimatedPressable>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  primary: {
    flex: 1,
    minHeight: 50,
    borderRadius: 14,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  primaryInner: {
    minHeight: 50,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryText: { fontSize: 16, fontWeight: '500', flexShrink: 1 },
});
