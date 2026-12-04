import { differenceInCalendarDays, isValid, parseISO } from "date-fns";
import type { ApplicationRecord } from "../../services/applications";
import type { OpportunityHomePursuit } from "../../services/opportunityHome";

export interface TrackingRow {
  id: string;
  destination: "application" | "plan";
  title: string;
  actionKey: string;
  task?: string;
  progress?: OpportunityHomePursuit["progress"];
  date: Date | null;
  dateKey: "myPlan.deadline" | "guidanceHome.dueDate";
  rank: number;
  primary: boolean;
}

function validDate(value: unknown) {
  if (typeof value !== "string") return null;
  const date = parseISO(value);
  return isValid(date) ? date : null;
}

const closed = new Set(["rejected", "withdrawn", "no_response", "archived", "expired"]);

export function buildApplicationQueue(
  applications: ApplicationRecord[],
  pursuits: OpportunityHomePursuit[],
  today: Date,
): TrackingRow[] {
  const plans = new Map(pursuits.map(plan => [plan.journey.opportunityId, plan]));
  const rows: TrackingRow[] = [];
  const seen = new Set<string>();

  function add(app: ApplicationRecord | undefined, plan?: OpportunityHomePursuit) {
    const opportunityId = app?.opportunity_id || plan?.journey.opportunityId;
    if (!opportunityId || seen.has(opportunityId)) return;
    seen.add(opportunityId);
    if (closed.has(app?.status ?? plan?.journey.state ?? "")) return;

    const submitted = app?.status === "submitted" || app?.status === "under_review";
    const interview = app?.status === "interview";
    const offer = app?.status === "offer";
    const confirm = !submitted && !interview && !offer && (app?.status === "needs_confirmation" ||
      Boolean(app?.application_opened_at) || plan?.nextAction.key === "confirm_application");
    const deadline = validDate(app?.opportunity_deadline) ?? validDate(plan?.opportunity.deadline ?? plan?.opportunity.close_date ?? plan?.opportunity.closeDate);
    const expired = deadline && differenceInCalendarDays(deadline, today) < 0;
    const preparing = !submitted && !interview && !offer && !confirm && !expired;
    const task = preparing && plan?.nextAction.key === "continue_task" ? plan.nextAction : null;
    const taskDate = validDate(task?.dueAt);
    const useTaskDate = taskDate && (!deadline || taskDate < deadline);
    const date = submitted || interview || offer ? null : useTaskDate ? taskDate : deadline;
    const days = date ? differenceInCalendarDays(date, today) : Infinity;
    const usePlan = plan && (!app || (preparing && (task || plan.nextAction.key === "open_application")));
    const id = usePlan ? plan.journey.id : app?.id;
    if (!id) return;

    let actionKey = "tracker.prepare";
    if (offer) actionKey = "myPlan.states.offer";
    else if (interview) actionKey = "tracker.interview";
    else if (submitted) actionKey = app?.status === "under_review" ? "applied.under_review" : "applied.submitted";
    else if (confirm) actionKey = "tracker.confirm";
    else if (expired) actionKey = "tracker.closed";
    else if (plan?.nextAction.key === "open_application") actionKey = "myPlan.openApplication";

    // Only pre-submission work can be urgent because of a closing date.
    let rank = 4;
    if (!expired && days <= 7) rank = 0;
    else if (confirm) rank = 1;
    else if (interview || offer) rank = 2;
    else if (preparing) rank = 3;
    else if (submitted) rank = 5;

    rows.push({
      id, destination: usePlan ? "plan" : "application",
      title: String(plan?.opportunity.title || app?.opportunity_title || ""),
      actionKey, task: task?.label, progress: task ? plan?.progress : undefined,
      date, dateKey: useTaskDate ? "guidanceHome.dueDate" : "myPlan.deadline",
      rank, primary: plan?.journey.priority === "primary",
    });
  }

  // The persisted application status wins when a plan and tracker overlap.
  for (const app of applications) add(app, plans.get(app.opportunity_id));
  for (const plan of pursuits) add(undefined, plan);
  return rows.sort((a, b) => a.rank - b.rank ||
    (a.date?.getTime() ?? Infinity) - (b.date?.getTime() ?? Infinity) ||
    Number(b.primary) - Number(a.primary) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}
