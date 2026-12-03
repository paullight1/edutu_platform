import { checkEligibility } from "../opportunities/eligibility.util";
import { toEligibilityProfile } from "../opportunities/eligibility-profile.util";

export type OpportunityEligibilityStatus =
  | "eligible"
  | "likely"
  | "unclear"
  | "ineligible";

export interface OpportunityDecisionSupportInput {
  eligibility: unknown;
  opportunity?: Record<string, unknown>;
  profile: unknown;
  matchScore: number | null;
  matchReasons?: string[] | null;
  matchRisks?: string[] | null;
  deadline?: Date | string | null;
  now?: Date;
}

export interface OpportunityDecisionSupport {
  eligibilityStatus: OpportunityEligibilityStatus;
  eligibilityConfidence: number;
  eligibilityReasons: string[];
  eligibilityBlockers: string[];
  matchScore: number | null;
  matchReasons: string[];
  matchRisks: string[];
  deadline: string | null;
  daysUntilDeadline: number | null;
}

function normalizedDeadline(
  value: Date | string | null | undefined,
): Date | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function limited(values: string[] | null | undefined): string[] {
  return (values ?? []).filter(Boolean).slice(0, 2);
}

export function buildOpportunityDecisionSupport(
  input: OpportunityDecisionSupportInput,
): OpportunityDecisionSupport {
  const now = input.now ?? new Date();
  const profile = toEligibilityProfile(input.profile, now);
  const verdict = checkEligibility(
    input.eligibility,
    profile,
    input.opportunity,
  );
  const deadline = normalizedDeadline(input.deadline);
  const daysUntilDeadline = deadline
    ? Math.ceil((deadline.getTime() - now.getTime()) / 86_400_000)
    : null;

  let eligibilityStatus: OpportunityEligibilityStatus;
  let eligibilityConfidence: number;
  let eligibilityReasons: string[];

  if (verdict.blockers.length > 0) {
    eligibilityStatus = "ineligible";
    eligibilityConfidence = 0.95;
    eligibilityReasons = [];
  } else if (verdict.status === "unknown") {
    eligibilityStatus = "unclear";
    eligibilityConfidence = 0.35;
    eligibilityReasons = verdict.unknowns;
  } else {
    eligibilityStatus = "eligible";
    eligibilityConfidence = 1;
    eligibilityReasons = [
      "Your profile matches the structured eligibility rules.",
    ];
  }

  return {
    eligibilityStatus,
    eligibilityConfidence,
    eligibilityReasons,
    eligibilityBlockers: verdict.blockers,
    matchScore: input.matchScore,
    matchReasons: limited(input.matchReasons),
    matchRisks: limited(input.matchRisks),
    deadline: deadline?.toISOString() ?? null,
    daysUntilDeadline,
  };
}
