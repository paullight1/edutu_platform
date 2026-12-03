import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useTheme } from '../context/ThemeContext';
import { withAlpha } from '../ui/BottomScrim';
import {
  Alert02Icon,
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  HugeiconsIcon,
} from '../ui/icons';

type FitPanelProps = {
  /** Tier headline, e.g. "Strong fit" — never a percentage. Unranked only. */
  heading: string;
  /** One sentence of what the tier means for this user. Unranked only. */
  blurb: string;
  /** Ranked heading — what this card is, e.g. "Why Edutu says so". */
  headline: string;
  reasons: string[];
  risks: string[];
  reasonsTitle: string;
  risksTitle: string;
  /**
   * False when Edutu has no ranking for this user yet. Drives the whole
   * variant switch below — an unranked read is not a verdict and must not be
   * dressed as one.
   */
  ranked: boolean;
  /** The way out of the unranked state. Omit to render it as a plain note. */
  onCompleteProfile?: () => void;
  completeProfileLabel?: string;
};

export function FitPanel({
  heading,
  blurb,
  headline,
  reasons,
  risks,
  reasonsTitle,
  risksTitle,
  ranked,
  onCompleteProfile,
  completeProfileLabel,
}: FitPanelProps) {
  const { colors, isDark, reducedMotion } = useTheme();

  if (!ranked) {
    const body = (
      <>
        <View style={styles.quietText}>
          <Text style={[styles.quietHeading, { color: colors.foreground }]}>
            {heading}
          </Text>
          <Text
            style={[styles.quietBlurb, { color: colors.mutedForeground }]}
            numberOfLines={2}
          >
            {blurb}
          </Text>
        </View>
        {onCompleteProfile ? (
          <HugeiconsIcon
            icon={ArrowRight01Icon}
            size={18}
            color={colors.accent}
            strokeWidth={2}
          />
        ) : null}
      </>
    );

    const quietStyle = [
      styles.quiet,
      {
        borderColor: colors.border,
        backgroundColor: isDark
          ? withAlpha(colors.foreground, 0.03)
          : withAlpha(colors.accent, 0.04),
      },
    ];

    // Only a Pressable when there is somewhere to go — a button that does
    // nothing is worse than a note, and screen readers announce it as one.
    return onCompleteProfile ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={completeProfileLabel ?? `${heading}. ${blurb}`}
        accessibilityHint={completeProfileLabel}
        onPress={onCompleteProfile}
        style={({ pressed }) => [...quietStyle, { opacity: pressed ? 0.7 : 1 }]}
      >
        {body}
      </Pressable>
    ) : (
      <View style={quietStyle}>{body}</View>
    );
  }

  // Ranked, but nothing to say about WHY: the verdict itself already sits in
  // the decision strip above, so a gradient card repeating it and stopping
  // there is a headline with no article under it.
  if (reasons.length === 0 && risks.length === 0) return null;

  return (
    <View style={[styles.wrap, { borderTopColor: colors.border }]}>
      <Text style={[styles.heading, { color: colors.foreground }]}>{headline}</Text>

      {reasons.length > 0 ? (
        <View style={styles.group}>
          <Text style={[styles.groupTitle, { color: colors.textSecondary }]}>{reasonsTitle}</Text>
          {reasons.map((reason, index) => (
            <Animated.View
              key={`${reason}-${index}`}
              entering={
                reducedMotion ? undefined : FadeInDown.duration(200)
              }
              style={styles.line}
            >
              <HugeiconsIcon
                icon={CheckmarkCircle02Icon}
                size={17}
                color={colors.success}
                strokeWidth={2}
              />
              <Text style={[styles.lineText, { color: colors.foreground }]}>{reason}</Text>
            </Animated.View>
          ))}
        </View>
      ) : null}

      {risks.length > 0 ? (
        <View style={styles.group}>
          <Text style={[styles.groupTitle, { color: colors.textSecondary }]}>{risksTitle}</Text>
          {risks.map((risk, index) => (
            <View key={`${risk}-${index}`} style={styles.line}>
              <HugeiconsIcon
                icon={Alert02Icon}
                size={17}
                color={colors.warning}
                strokeWidth={2}
              />
              <Text style={[styles.lineText, { color: colors.foreground }]}>{risk}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 12, gap: 6 },
  heading: { fontSize: 20, fontWeight: '500' },
  group: { marginTop: 8, gap: 8 },
  groupTitle: { fontSize: 12, fontWeight: '500' },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  lineText: { flex: 1, fontSize: 14, lineHeight: 20 },
  // ── Unranked: a note, not a verdict ────────────────────────────────────
  quiet: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  quietText: { flex: 1, gap: 1 },
  quietHeading: { fontSize: 15, fontWeight: '500', letterSpacing: -0.1 },
  quietBlurb: { fontSize: 12.5, lineHeight: 17 },
});
