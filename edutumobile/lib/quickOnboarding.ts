import type { Country } from '../data/onboarding-data';
import type { Opportunity } from '@edutu/core/src/types/opportunity';

export const studyGoals = {
  BSc: { label: 'bachelors', ambition: "Pursue a bachelor's degree", query: 'undergraduate', matches: /\b(undergraduate|bachelor'?s?|bsc)\b/i },
  MSc: { label: 'masters', ambition: "Pursue a master's degree", query: 'master', matches: /\b(master'?s?|msc)\b/i },
  PhD: { label: 'phd', ambition: "Pursue a doctorate", query: 'doctoral', matches: /\b(doctor(al|ate)|ph\.?d)\b/i },
} as const;
export type StudyGoal = keyof typeof studyGoals;

export function mobileOnboardingVariant(userId: string, setting = process.env.EXPO_PUBLIC_QUICK_ONBOARDING) {
  if (!userId || setting !== 'pilot') return undefined;
  let hash = 2166136261;
  for (const char of 'mobile_quick_onboarding_v1:' + userId) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  }
  return (hash >>> 0) % 2 === 0 ? 'control' as const : 'quick' as const;
}

export function hasOpenStudyWindow(row: Opportunity, now = Date.now()) {
  const cutoff = Date.parse(row.deadline ?? '');
  if (!Number.isFinite(cutoff) || cutoff <= now) return false;
  if (row.openDate && !(Date.parse(row.openDate) <= now)) return false;
  return !row.trust?.deadlineNeedsReview &&
    (!row.trust?.deadlineConfidence || row.trust.deadlineConfidence === 'explicit');
}

export function selectStudyOpportunity(rows: Opportunity[], country: Country, goal: StudyGoal, now = Date.now()) {
  for (const row of rows) {
    if (!hasOpenStudyWindow(row, now) || row.eligibilityStatus === 'ineligible') continue;
    if (!studyGoals[goal].matches.test([row.title, ...(row.tags ?? [])].join(' '))) continue;
    const countries = row.eligibility?.countries;
    if (!Array.isArray(countries)) continue;
    const scope = countries.map(value => String(value).trim().toLowerCase());
    const local = scope.includes(country.code.toLowerCase()) || scope.includes(country.name.toLowerCase());
    const worldwide = scope.some(value => ['worldwide', 'all countries', 'global', 'all nationalities'].includes(value));
    if (local || worldwide) return { row, worldwide: !local };
  }
  return null;
}
