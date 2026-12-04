import { describe, expect, it } from "vitest";
import { buildApplicationQueue } from "./applicationQueue";
import type { ApplicationRecord, RecordedStatus } from "../../services/applications";
import type { OpportunityHomePursuit } from "../../services/opportunityHome";

const today = new Date(2026, 11, 4, 12);
function application(id: string, status: RecordedStatus, deadline?: string): ApplicationRecord {
  return { id, user_id: "user", opportunity_id: id, opportunity_title: id, opportunity_category: "", applied_at: null, notes: null, status, opportunity_deadline: deadline };
}
const plan: OpportunityHomePursuit = {
  journey: { id: "plan", opportunityId: "grant", state: "preparing", priority: "primary", version: 1, eligibilityStatus: "likely" },
  opportunity: { title: "Grant" }, tasks: [], progress: { totalRequired: 3, completedRequired: 1, percent: 33 },
  nextAction: { key: "continue_task", label: "Request transcript", dueAt: "2026-12-19" },
};

describe("application queue", () => {
  it("ranks near deadlines before confirmations, interviews and later tasks regardless of input order", () => {
    const rows = [application("old", "draft", "2026-10-01"), application("interview", "interview"), application("confirm", "needs_confirmation"), application("today", "draft", "2026-12-04")];
    expect(buildApplicationQueue(rows, [plan], today).map(r => r.id)).toEqual(["today", "confirm", "interview", "plan", "old"]);
  });

  it("keeps the task and exact plan destination and uses the earlier submission deadline", () => {
    const rows = buildApplicationQueue([application("grant", "draft", "2026-12-05")], [plan], today);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "plan", task: "Request transcript", progress: { completedRequired: 1 }, dateKey: "myPlan.deadline", rank: 0 });
  });

  it("uses the recorded submission or closure even when a stale plan still asks for confirmation", () => {
    const stale = { ...plan, nextAction: { key: "confirm_application", label: "Confirm" } };
    expect(buildApplicationQueue([application("grant", "rejected")], [stale], today)).toEqual([]);
    const rows = buildApplicationQueue([application("grant", "submitted", "2026-12-04")], [stale], today);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "grant", destination: "application", actionKey: "applied.submitted", date: null });
  });

  it("keeps invalid dates out of urgency and distinguishes an opened draft from a submission", () => {
    const row = { ...application("opened", "draft", "invalid"), application_opened_at: "2026-12-01" };
    expect(buildApplicationQueue([row], [], today)[0]).toMatchObject({ actionKey: "tracker.confirm", date: null });
  });
});
