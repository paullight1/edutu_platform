import { describe, expect, it } from "vitest";
import type { Deadline } from "../../services/deadlines";
import { selectUpcomingDeadlines } from "./upcomingDeadlines";

const today = new Date(2026, 11, 3, 23, 55);
function row(id: string, date: string, type: Deadline["type"] = "bookmark", status?: string): Deadline {
  return { id: `${type}:${id}`, sourceId: id, title: id, type, status, deadline: date, daysUntil: 42, category: "", urgency: "later" };
}

describe("dashboard deadlines", () => {
  it("ranks the full set before previewing and uses the local calendar day", () => {
    const rows = [
      ...Array.from({ length: 8 }, (_, i) => row(String(i), "2026-11-06")),
      row("next year", "2027-02-02"), row("bad", "2026-11-31"), row("rolling", "Rolling"),
      row("tomorrow", "2026-12-04"), row("today", "2026-12-03"),
    ];
    expect(selectUpcomingDeadlines(rows, today).map(d => [d.title, d.daysUntil]))
      .toEqual([["today", 0], ["tomorrow", 1], ["next year", 61]]);
    expect(selectUpcomingDeadlines(rows, new Date(2026, 11, 4)).map(d => d.title))
      .toEqual(["tomorrow", "next year"]);
  });

  it("keeps a draft over its saved duplicate and retains an independent goal with the same ID", () => {
    const rows = [
      row("same", "2026-12-03", "application", "draft"),
      row("same", "2026-12-03"),
      row("same", "2026-12-03", "goal"),
      row("done", "2026-12-03", "goal", "completed"),
    ];
    for (const order of [rows, [...rows].reverse()]) {
      expect(selectUpcomingDeadlines(order, today).map(d => d.id)).toEqual(["application:same", "goal:same"]);
    }
  });

  it.each(["submitted", "interview", "offer", "withdrawn", "rejected", "no_response"])(
    "retires both the application deadline and saved copy for %s", status => {
      expect(selectUpcomingDeadlines([
        row("opp", "2027-01-01"),
        row("opp", "2027-01-01", "application", status),
      ], today)).toEqual([]);
    },
  );
});
