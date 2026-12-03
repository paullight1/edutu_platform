import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { ChevronRight, type LucideIcon } from 'lucide-react-native';

import { AnimatedPressable } from '../ui/AnimatedPressable';
import { useTheme } from '../context/ThemeContext';

export function OpportunityActionList({ title, children }: { title: string; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.list, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.foreground }]}>{title}</Text>
      {children}
    </View>
  );
}

export function OpportunityActionIcon({ icon: Icon }: { icon: LucideIcon }) {
  const { colors, isDark } = useTheme();
  return (
    <Icon size={17} color={isDark ? colors.accentLight : colors.accent} strokeWidth={1.8} accessible={false} />
  );
}

export function OpportunityActionRow({
  icon, label, detail, onPress, busy = false, disabled = false, expanded, hint,
}: {
  icon: LucideIcon;
  label: string;
  detail?: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  expanded?: boolean;
  hint?: string;
}) {
  const { colors } = useTheme();
  return (
    <AnimatedPressable
      focusColor={colors.accent}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint ?? detail}
      accessibilityState={{ busy, disabled, expanded }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.row, { borderTopColor: colors.border }]}
    >
      <OpportunityActionIcon icon={icon} />
      <View style={styles.copy}>
        <Text style={[styles.label, { color: colors.foreground }]}>{label}</Text>
        {detail ? <Text style={[styles.detail, { color: colors.textSecondary }]}>{detail}</Text> : null}
      </View>
      {busy ? <ActivityIndicator size="small" color={colors.accent} /> : (
        <ChevronRight size={16} color={colors.textSecondary}
          style={expanded ? styles.expanded : undefined} />
      )}
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  list: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, borderCurve: 'continuous' },
  heading: { fontSize: 15, fontWeight: '500', paddingHorizontal: 13, paddingVertical: 11 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 50, paddingVertical: 7,
    paddingHorizontal: 12, borderTopWidth: StyleSheet.hairlineWidth,
  },
  copy: { flex: 1, gap: 2 },
  label: { fontSize: 14, fontWeight: '500' },
  detail: { fontSize: 12, lineHeight: 16 },
  expanded: { transform: [{ rotate: '90deg' }] },
});
