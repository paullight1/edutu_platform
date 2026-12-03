import { StyleSheet, Text, View } from 'react-native';
import { ArrowRight, CalendarDays } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../context/ThemeContext';
import { AnimatedPressable } from '../ui/AnimatedPressable';
import { getDeadlineBadge } from '@edutu/core/src/utils/deadline';
import type { OpportunityJourneyView } from '@edutu/core/src/types/opportunityJourney';

export default function JourneyCard({ item, onContinue, compact = false }: {
  item: OpportunityJourneyView; onContinue: () => void; compact?: boolean;
}) {
  const { t } = useTranslation('home');
  const { colors } = useTheme();
  const title = typeof item.opportunity.title === 'string' ? item.opportunity.title : t('myPlan.opportunity');
  const organization = typeof item.opportunity.organization === 'string' ? item.opportunity.organization : '';
  const percent = Number.isFinite(item.progress.percent) ? Math.max(0, Math.min(100, item.progress.percent)) : 0;
  const deadline = getDeadlineBadge(typeof item.opportunity.deadline === 'string' ? item.opportunity.deadline : null);
  const status = item.journey.state === 'application_opened'
    ? t('myPlan.applicationOpened', { defaultValue: 'Application opened' })
    : t(`myPlan.status.${item.journey.state}`, { defaultValue: item.journey.state.replaceAll('_', ' ') });
  const deadlineLabel = deadline.level === 'expired'
    ? t('myPlan.deadlinePassed', { defaultValue: 'Deadline passed' })
    : deadline.label;
  const deadlineColor = deadline.isUrgent ? colors.warning : colors.textSecondary;
  return (
    <AnimatedPressable accessibilityRole="button" accessibilityLabel={t('myPlan.continueNamed', { title })}
      accessibilityHint={t('myPlan.openHint')} onPress={onContinue} focusColor={colors.accent}
      style={[s.card, !compact && s.stageCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
      {!compact && <View style={s.row}>
        <Text style={[s.status, { color: colors.textSecondary }]}>{status}</Text>
        {deadline.level !== 'none' && <View style={s.deadline}>
          <CalendarDays size={12} color={deadlineColor} />
          <Text style={[s.meta, s.deadlineText, { color: deadlineColor }]}>{deadlineLabel}</Text>
        </View>}
      </View>}
      <View style={s.heading}>
        <View style={s.titleBody}>
          {compact && organization ? <Text numberOfLines={1} style={[s.meta, { color: colors.textSecondary }]}>{organization}</Text> : null}
          <Text numberOfLines={compact ? 2 : 3} style={[s.title, !compact && s.stageTitle, { color: colors.foreground }]}>{title}</Text>
          {!compact && organization ? <Text numberOfLines={1} style={[s.meta, { color: colors.textSecondary }]}>{organization}</Text> : null}
        </View>
        {compact && <ArrowRight size={18} color={colors.accent} />}
      </View>
      {item.progress.totalRequired > 0 && <View style={s.progress}>
        <View accessibilityRole="progressbar" accessibilityLabel={t('myPlan.preparation')}
          accessibilityValue={{ min: 0, max: 100, now: percent }} style={[s.track, { backgroundColor: colors.border }]}>
          <View style={[s.fill, { width: `${percent}%`, backgroundColor: colors.accent }]} />
        </View>
        <Text style={[s.meta, { color: colors.textSecondary }]}>{item.progress.completedRequired} of {item.progress.totalRequired} ready</Text>
      </View>}
      <View style={[s.footer, !compact && [s.stageFooter, { borderColor: colors.border }]]}>
        <Text numberOfLines={2} style={[s.next, { color: compact ? colors.textSecondary : colors.foreground }]}>{item.nextAction.label}</Text>
        {!compact && <ArrowRight size={16} color={colors.textSecondary} />}
      </View>
    </AnimatedPressable>
  );
}
const s = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 9, overflow: 'hidden' },
  stageCard: { paddingHorizontal: 15, paddingVertical: 12, gap: 9, borderRadius: 13 },
  heading: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  titleBody: { flex: 1, minWidth: 0, gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' },
  status: { fontSize: 12, fontWeight: '500' },
  title: { fontSize: 16, lineHeight: 21, fontWeight: '500' },
  stageTitle: { fontSize: 17, lineHeight: 23, letterSpacing: -0.18 },
  meta: { fontSize: 12, lineHeight: 18 },
  deadline: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  deadlineText: { flexShrink: 1 },
  progress: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  track: { height: 5, borderRadius: 3, overflow: 'hidden', flex: 1, minWidth: 64 },
  fill: { height: '100%', borderRadius: 3 },
  footer: { borderRadius: 9, paddingVertical: 5, paddingHorizontal: 6, flexDirection: 'row', alignItems: 'center', gap: 8 },
  stageFooter: { borderTopWidth: StyleSheet.hairlineWidth, borderRadius: 0, paddingTop: 9, paddingBottom: 0, paddingHorizontal: 0 },
  next: { flex: 1, fontSize: 13, lineHeight: 19, fontWeight: '500' },
});
