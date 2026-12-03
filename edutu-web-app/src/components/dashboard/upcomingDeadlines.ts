import { differenceInCalendarDays, isValid, parseISO } from "date-fns";
import type { Deadline } from "../../services/deadlines";

export interface UpcomingDeadline extends Deadline {
  due: Date;
}

const finishedApplications = new Set([
  "submitted", "applied", "under_review", "interview", "accepted", "offer",
  "rejected", "withdrawn", "no_response",
]);

export function selectUpcomingDeadlines(deadlines: Deadline[], today: Date): UpcomingDeadline[] {
  // A submitted application also retires the saved copy of its submission deadline.
  const finished = new Set(deadlines
    .filter(row => row.type === "application" && finishedApplications.has(row.status ?? ""))
    .map(row => row.sourceId)
    .filter(Boolean));
  const unique = new Map<string, UpcomingDeadline>();
  for (const row of deadlines) {
    if (row.type !== "goal" && finished.has(row.sourceId)) continue;
    if (row.type === "goal" && (row.status === "completed" || row.status === "archived")) continue;

    const due = parseISO(row.deadline);
    if (!isValid(due)) continue;
    const daysUntil = differenceInCalendarDays(due, today);
    if (daysUntil < 0) continue;

    // Goals have their own identity even if their ID matches an opportunity ID.
    const key = row.type === "goal" ? `goal:${row.sourceId || row.id}` : `opp:${row.sourceId || row.id}`;
    const existing = unique.get(key);
    if (!existing || (row.type === "application" && existing.type === "bookmark")) {
      unique.set(key, { ...row, daysUntil, due });
    }
  }
  return [...unique.values()].sort((a, b) =>
    a.due.getTime() - b.due.getTime() || a.title.localeCompare(b.title) || a.id.localeCompare(b.id),
  );
}
