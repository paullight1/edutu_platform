import { StyleSheet, Text, View } from 'react-native';
import { ArrowRight } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { useGoals } from '@edutu/core/src/hooks/useGoals';
import { supabase } from '../../lib/supabase';
import { useTheme } from '../context/ThemeContext';
import { AnimatedPressable } from '../ui/AnimatedPressable';

export function PlanGoalPreview({ userId, onViewGoals }: { userId: string; onViewGoals: () => void }) {
  const { colors } = useTheme();
  const router = useRouter();
  const { goals, isLoading } = useGoals(supabase, userId);
  const goal = goals.find(value => value.status === 'active');
  const progress = goal && Number.isFinite(goal.progress) ? Math.max(0, Math.min(100, goal.progress)) : 0;
  return (
    <AnimatedPressable focusColor={colors.accent} accessibilityRole="button" accessibilityLabel={goal ? `Open goal: ${goal.title}` : 'View your goals'}
      onPress={() => {
        if (goal) router.push({ pathname: '/goals/[id]', params: { id: goal.id } });
        else onViewGoals();
      }}
      style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <View style={styles.body}>
        <Text numberOfLines={2} style={[styles.title, { color: colors.foreground }]}>{goal?.title ?? 'View goals'}</Text>
        {goal ? <>
          {goal.description ? <Text numberOfLines={1} style={{ color: colors.textSecondary, fontSize: 12 }}>{goal.description}</Text> : null}
          <View style={styles.progressRow}>
            <View accessibilityRole="progressbar" accessibilityLabel="Goal progress" accessibilityValue={{ min: 0, max: 100, now: progress }}
              style={[styles.track, { backgroundColor: colors.muted }]}>
              <View style={{ height: '100%', width: `${progress}%`, backgroundColor: colors.accent }} />
            </View>
            <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{progress}%</Text>
          </View>
        </> : isLoading ? <Text style={{ color: colors.textSecondary, fontSize: 13 }}>Loading goals…</Text> : null}
      </View>
      <ArrowRight size={18} color={colors.accent} />
    </AnimatedPressable>
  );
}
const styles = StyleSheet.create({
  card: { borderRadius: 16, borderWidth: 1, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 72 },
  body: { flex: 1, gap: 4, minWidth: 0 },
  title: { fontSize: 15, lineHeight: 21, fontWeight: '500' },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  track: { height: 5, borderRadius: 3, flex: 1, overflow: 'hidden' },
});
