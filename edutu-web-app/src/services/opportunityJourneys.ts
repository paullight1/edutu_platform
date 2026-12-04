import { productApiRequest } from "./productApi";

export type OpportunityPublicStage =
  | "discover"
  | "pursuing"
  | "applied"
  | "outcome";

export type OpportunityJourneyState =
  | "shortlisted"
  | "pursuing"
  | "preparing"
  | "ready_to_apply"
  | "application_opened"
  | "applied"
  | "interview"
  | "offer"
  | "rejected"
  | "withdrawn"
  | "no_response"
  | "expired"
  | "archived";

export interface OpportunityJourneyView {
  journey: {
    id: string;
    opportunityId: string;
    state: OpportunityJourneyState;
    priority: "primary" | "secondary" | "none";
    version: number;
    eligibilityStatus: "eligible" | "likely" | "unclear" | "ineligible";
  };
  opportunity: Record<string, unknown>;
  tasks: Array<{
    id: string;
    title: string;
    status: "pending" | "in_progress" | "completed" | "skipped";
    required: boolean;
  }>;
  nextAction: {
    key: "activate" | "continue_task" | "open_application" | "confirm_application" | "update_outcome" | "review_learning";
    label: string;
    taskId: string | null;
    dueAt: string | null;
  };
  progress: {
    completedRequired: number;
    totalRequired: number;
    percent: number;
  };
}

export type OpportunityOutcome = "offer" | "rejected" | "withdrawn" | "no_response" | "expired";

function mutationIdentity(expectedVersion: number) {
  return { expectedVersion, idempotencyKey: `web-plan-${crypto.randomUUID()}` };
}

async function postJourneyMutation(
  journeyId: string,
  route: "application-opened" | "application-confirmed" | "outcome",
  expectedVersion: number,
  token: string,
  extra: Record<string, string> = {},
  options: Pick<RequestInit, "signal"> = {},
): Promise<OpportunityJourneyView> {
  const body = { ...mutationIdentity(expectedVersion), ...extra };
  return productApiRequest<OpportunityJourneyView>(
    `/me/opportunity-journeys/${encodeURIComponent(journeyId)}/${route}`,
    token,
    {
      method: "POST",
      headers: { "Idempotency-Key": body.idempotencyKey },
      body: JSON.stringify(body),
      ...options,
    },
  );
}

export function markApplicationOpened(
  journeyId: string,
  expectedVersion: number,
  token: string,
  options?: Pick<RequestInit, "signal">,
) {
  return postJourneyMutation(journeyId, "application-opened", expectedVersion, token, {}, options);
}

export function confirmApplication(
  journeyId: string,
  expectedVersion: number,
  token: string,
  options?: Pick<RequestInit, "signal">,
) {
  return postJourneyMutation(journeyId, "application-confirmed", expectedVersion, token, {}, options);
}

export function recordJourneyOutcome(
  journeyId: string,
  expectedVersion: number,
  outcome: OpportunityOutcome,
  token: string,
  options?: Pick<RequestInit, "signal">,
) {
  return postJourneyMutation(journeyId, "outcome", expectedVersion, token, { outcome }, options);
}

export async function listOpportunityJourneys(
  stage: OpportunityPublicStage,
  token: string,
): Promise<OpportunityJourneyView[]> {
  const data = await productApiRequest<unknown>(
    `/me/opportunity-journeys?stage=${encodeURIComponent(stage)}`,
    token,
  );

  return Array.isArray(data) ? (data as OpportunityJourneyView[]) : [];
}

export async function createOpportunityJourney(
  opportunityId: string,
  token: string,
): Promise<OpportunityJourneyView> {
  const idempotencyKey = `web-plan-${Date.now()}-${opportunityId}`;
  return productApiRequest<OpportunityJourneyView>(
    "/me/opportunity-journeys",
    token,
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({
        opportunityId,
        action: "pursue",
        idempotencyKey,
      }),
    },
  );
}

export async function getOpportunityJourney(
  journeyId: string,
  token: string,
  options: Pick<RequestInit, "signal"> = {},
): Promise<OpportunityJourneyView> {
  return productApiRequest<OpportunityJourneyView>(
    `/me/opportunity-journeys/${encodeURIComponent(journeyId)}`,
    token,
    options,
  );
}

export async function updateJourneyTask(
  journeyId: string,
  taskId: string,
  input: {
    expectedVersion: number;
    status: "pending" | "in_progress" | "completed" | "skipped";
  },
  token: string,
  options: Pick<RequestInit, "signal"> = {},
): Promise<OpportunityJourneyView> {
  const idempotencyKey = `web-plan-task-${Date.now()}-${taskId}`;
  return productApiRequest<OpportunityJourneyView>(
    `/me/opportunity-journeys/${encodeURIComponent(journeyId)}/tasks/${encodeURIComponent(taskId)}`,
    token,
    {
      method: "PATCH",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({
        ...input,
        idempotencyKey,
      }),
      ...options,
    },
  );
}
