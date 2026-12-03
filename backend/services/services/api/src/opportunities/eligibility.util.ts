import {
  applicantEducationLevel,
  opportunityEducationLevel,
} from "./profile-fit.util";

export type EligibilityStatus = "matched" | "ineligible" | "unknown";

export interface EligibilityProfile {
  country?: string | null;
  fieldOfStudy?: string | null;
  citizenship?: string | null;
  age?: number | null;
  degree?: string | null;
}

const worldwide = new Set(["any", "all", "worldwide", "global", "anywhere"]);
const supportedKeys = new Set([
  "source_evidence",
  "fields_of_study",
  "countries",
  "country_basis",
  "age_min",
  "age_max",
  "degree_levels",
  "gender",
  "unrestricted",
  "rules_complete",
]);
const degreeLevels =
  /^(high school|undergraduate|bachelor(?:'s)?|graduate|master(?:'s)?|doctoral|phd|professional)$/;
const regionNames = new Intl.DisplayNames(["en"], {
  type: "region",
  fallback: "none",
});

// ICU supplies the same English names the extractor requests. Non-country
// regions and unrecognised regional phrases need provider clarification.
const countryNames = new Map<string, string>();
for (const a of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
  for (const b of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
    const code = a + b;
    if (["EU", "EZ", "UN", "ZZ", "QO", "XA", "XB"].includes(code)) continue;
    const name = regionNames.of(code)?.toLowerCase();
    if (!name) continue;
    countryNames.set(code.toLowerCase(), name);
    countryNames.set(name, name);
  }
}
countryNames.set("usa", "united states");
countryNames.set("united states of america", "united states");
countryNames.set("uk", "united kingdom");

function countryName(value: string | null | undefined) {
  return countryNames.get(value?.trim().toLowerCase() ?? "");
}

function stringList(value: unknown): string[] | null {
  if (
    !Array.isArray(value) ||
    !value.every((v) => typeof v === "string" && v.trim())
  )
    return null;
  return value.map((v) => v.trim().toLowerCase());
}

function ageNumber(value: unknown): number | null {
  if (
    typeof value !== "number" &&
    !(typeof value === "string" && /^\d+$/.test(value))
  )
    return null;
  const age = Number(value);
  return Number.isInteger(age) && age >= 0 && age < 150 ? age : null;
}

// Known conditions for which the profile or the rule schema lacks evidence.
// Apply only to eligibility statements, where the text describes applicants.
const unsupportedRequirement =
  /\b(?:minimum\s+(?:c?gpa|grade point average)|(?:c?gpa|grade point average)\s+(?:of\s+)?(?:at least\s+)?\d|(?:\d+|one|two|three|four|five)\+?\s+years?\s+(?:of\s+)?(?:(?:relevant|professional|work|research|industry|leadership)\s+)*experience|(?:legal\s+right|authori[sz](?:ed|ation))\s+to\s+work|(?:women|men|female|male)\s+only|only\s+(?:women|men|female|male))\b/i;

export function hasUnsupportedApplicantRequirement(
  requirements: readonly string[],
): boolean {
  return requirements.some((text) => unsupportedRequirement.test(text));
}

/** Evaluate every declared rule. Unknown evidence prevents a recommendation but
 * is kept separate from a proven mismatch on opportunity detail screens. */
export function checkEligibility(
  raw: unknown,
  profile: EligibilityProfile,
  opportunity: Record<string, unknown> = {},
) {
  const blockers: string[] = [];
  const unknowns: string[] = [];
  const rules =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const metadata = (opportunity.metadata ?? {}) as Record<string, unknown>;
  const writtenRules = [
    opportunity.requirements,
    opportunity.eligibilityCriteria,
    opportunity.eligibility_criteria,
    metadata.requirements,
    metadata.eligibility_criteria,
    rules.source_evidence,
  ]
    .flat()
    .filter((v): v is string => typeof v === "string" && Boolean(v.trim()));
  let evidence = rules.unrestricted === true;

  if (
    Object.entries(rules).some(
      ([key, value]) => !supportedKeys.has(key) && value != null,
    ) ||
    (Object.keys(rules).length > 0 && rules.rules_complete !== true) ||
    hasUnsupportedApplicantRequirement(writtenRules)
  ) {
    unknowns.push("Additional provider requirements need confirmation.");
  }

  if (rules.gender != null)
    unknowns.push("The gender requirement needs confirmation.");
  if (rules.countries != null) {
    const countries = stringList(rules.countries);
    if (!countries) {
      unknowns.push("The country restriction needs confirmation.");
    } else if (countries.length) {
      evidence = true;
      const anyCountry = countries.some((c) => worldwide.has(c));
      if (anyCountry && !countries.every((c) => worldwide.has(c))) {
        unknowns.push("The country restrictions conflict.");
      } else if (!anyCountry) {
        const allowed = countries.map(countryName);
        // Older listings did not distinguish residence from citizenship. Only
        // confirm those if either interpretation gives the same positive result.
        const basis = rules.country_basis;
        const locations =
          basis === "citizenship"
            ? [profile.citizenship]
            : basis === "residence"
              ? [profile.country]
              : [profile.country, profile.citizenship];
        const matches = locations
          .map(countryName)
          .map((v) => (v ? allowed.includes(v) : null));
        if (
          allowed.some((name) => name === undefined) ||
          (basis != null && basis !== "residence" && basis !== "citizenship")
        ) {
          unknowns.push(
            "The provider’s country restriction needs confirmation.",
          );
        } else if (matches.every((m) => m === false)) {
          blockers.push(`Open to applicants from: ${countries.join(", ")}`);
        } else if (!matches.every(Boolean)) {
          unknowns.push(
            "Confirm the applicant’s citizenship or country of residence.",
          );
        }
      }
    }
  }

  const min = ageNumber(rules.age_min);
  const max = ageNumber(rules.age_max);
  if (
    (rules.age_min != null && min === null) ||
    (rules.age_max != null && max === null) ||
    (min !== null && max !== null && min > max)
  ) {
    unknowns.push("The provider’s age range needs confirmation.");
  } else if (min !== null || max !== null) {
    evidence = true;
    const age = ageNumber(profile.age);
    if (age === null) unknowns.push("Confirm your age.");
    else if (min !== null && age < min) blockers.push(`Minimum age: ${min}`);
    else if (max !== null && age > max)
      blockers.push(`Age limit: up to ${max}`);
  }

  if (rules.fields_of_study != null) {
    const fields = stringList(rules.fields_of_study);
    if (!fields) unknowns.push("The subject restriction needs confirmation.");
    else if (fields.length) {
      evidence = true;
      const subject = profile.fieldOfStudy?.trim().toLowerCase();
      if (!subject) unknowns.push("Confirm your field of study.");
      else if (!fields.includes(subject))
        unknowns.push(
          "Confirm whether the provider accepts your field of study.",
        );
    }
  }

  if (rules.degree_levels != null) {
    const levels = stringList(rules.degree_levels);
    if (!levels || levels.some((level) => !degreeLevels.test(level))) {
      unknowns.push("The required education level needs confirmation.");
    } else if (levels.length) {
      evidence = true;
      const degree = applicantEducationLevel(profile.degree);
      if (!degree) {
        unknowns.push("Confirm your education level.");
      } else if (
        !levels.some((level) => degree === opportunityEducationLevel(level))
      ) {
        blockers.push(`Requires ${levels.join(" or ")}-level study`);
      }
    }
  }

  if (!evidence)
    unknowns.push(
      "Eligibility must be confirmed from the official opportunity details.",
    );
  const status: EligibilityStatus = blockers.length
    ? "ineligible"
    : unknowns.length
      ? "unknown"
      : "matched";
  return { status, blockers, unknowns };
}
