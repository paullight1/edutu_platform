import { buildDeadlineMonth, deadlineDayKey, groupPlanDeadlines } from '../lib/deadlinePresentation';
import type { DeadlineItem } from '../packages/core/src/services/deadlines';
const now = Date.parse('2026-09-09T12:00:00Z');
const row = (id: string, deadline: string, type: DeadlineItem['type'] = 'bookmarked'): DeadlineItem => ({ id: `${type}-${id}`, opportunityId: id, title: id, organization: 'Org', deadline, type, daysRemaining: 999 });
it('separates past dates and sorts upcoming deadlines instead of presenting expired work as this week', () => {
  const groups = groupPlanDeadlines([row('later', '2026-09-14T12:00:00Z'), row('past', '2026-09-01T12:00:00Z'), row('soon', '2026-09-10T12:00:00Z')], now);
  expect(groups.thisWeek.map(item => item.opportunityId)).toEqual(['soon', 'later']);
  expect(groups.pastDue[0].daysRemaining).toBe(-8);
});
it('shows one deadline for a saved and applied opportunity, keeping applied status', () => {
  const date = '2026-09-10T12:00:00Z';
  const groups = groupPlanDeadlines([row('one', date, 'applied'), row('one', date)], now);
  expect(groups.thisWeek).toHaveLength(1);
  expect(groups.thisWeek[0].type).toBe('applied');
});

it('shows date-only deadlines on the stated calendar day and excludes other months', () => {
  const leapDay = row('leap', '2028-02-29');
  const february = buildDeadlineMonth(new Date(2028, 1, 15), [
    leapDay, row('next', '2028-03-01'), row('invalid', 'unknown'),
  ]);
  expect(february.leading).toBe(2);
  expect(february.days).toHaveLength(29);
  expect(deadlineDayKey(february.days[28])).toBe('2028-02-29');
  expect([...february.byDay]).toEqual([['2028-02-29', [leapDay]]]);
});
