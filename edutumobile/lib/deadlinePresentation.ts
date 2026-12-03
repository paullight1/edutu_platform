import type { DeadlineItem } from '../packages/core/src/services/deadlines';

export function deadlineDayKey(value: Date | string): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function buildDeadlineMonth(month: Date, items: DeadlineItem[]) {
  const year = month.getFullYear();
  const index = month.getMonth();
  const first = new Date(year, index, 1);
  const days = new Date(year, index + 1, 0).getDate();
  const monthKey = deadlineDayKey(first).slice(0, 7);
  const byDay = new Map<string, DeadlineItem[]>();
  for (const item of items) {
    const key = deadlineDayKey(item.deadline);
    if (key.slice(0, 7) !== monthKey) continue;
    const entries = byDay.get(key);
    if (entries) entries.push(item);
    else byDay.set(key, [item]);
  }
  return {
    leading: first.getDay(),
    days: Array.from({ length: days }, (_, i) => new Date(year, index, i + 1)),
    byDay,
  };
}

/** One opportunity per date, with past deadlines separated from upcoming work. */
export function groupPlanDeadlines(items: DeadlineItem[], now: number) {
  const unique = new Map<string, DeadlineItem>();
  for (const item of items) {
    const key = `${item.opportunityId}:${item.deadline}`;
    if (!unique.has(key) || item.type === 'applied') unique.set(key, item);
  }
  const groups = { thisWeek: [] as DeadlineItem[], nextWeek: [] as DeadlineItem[], thisMonth: [] as DeadlineItem[], later: [] as DeadlineItem[], pastDue: [] as DeadlineItem[] };
  const day = 86400000;
  [...unique.values()].sort((a, b) => new Date(a.deadline).getTime() - new Date(b.deadline).getTime()).forEach(item => {
    const diff = new Date(item.deadline).getTime() - now;
    const daysRemaining = Math.ceil(diff / day);
    const bucket = daysRemaining < 0 ? 'pastDue' : diff <= 7 * day ? 'thisWeek' : diff <= 14 * day ? 'nextWeek' : diff <= 30 * day ? 'thisMonth' : 'later';
    groups[bucket].push({ ...item, daysRemaining });
  });
  return groups;
}
