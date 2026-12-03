import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../context/ThemeContext';

/**
 * A solid scrim pinned to the bottom of the screen, sitting *behind* the
 * floating tab bar to give navigation a readable background in both modes.
 *
 * Render it as the last child of a screen's root container (after the ScrollView/
 * FlatList, before/behind the tab bar). It's non-interactive (pointerEvents none).
 *
 *   <View style={{ flex: 1 }}>
 *     <FlatList … />
 *     <BottomScrim />
 *   </View>
 */
export function BottomScrim({ height = 140 }: { height?: number }) {
  const { colors, isDark } = useTheme();
  return <BottomScrimView height={height} base={colors.background} isDark={isDark} />;
}

/**
 * The same scrim, but with the theme passed in. Use this where the caller
 * already has `colors`/`isDark` as props and must not reach for context —
 * BottomNav is rendered standalone in tests and would throw on useTheme().
 */
export function BottomScrimView({
  height = 140,
  base,
  isDark,
}: {
  height?: number;
  base: string;
  isDark: boolean;
}) {
  return <View pointerEvents="none" style={[styles.wrap, { height, backgroundColor: withAlpha(base, isDark ? 0.90 : 0.84) }]} />;
}

/** Accepts #RGB / #RRGGBB / rgb()/rgba() and returns an rgba() with the given alpha. */
export function withAlpha(color: string, alpha: number): string {
  if (color.startsWith('#')) {
    let hex = color.slice(1);
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  const nums = color.match(/[\d.]+/g);
  if (nums && nums.length >= 3) {
    return `rgba(${nums[0]}, ${nums[1]}, ${nums[2]}, ${alpha})`;
  }
  return color;
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 5,
  },
});
