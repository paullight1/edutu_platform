import {
  Opportunity,
  PROFILE_CHECKED_ELIGIBILITY_POLICY,
} from '../types/opportunity';

/**
 * Personalized surfaces must only use rows carrying the versioned profile
 * verdict. Explicit catalog callers can render unknown rows without using
 * this helper.
 */
export function isVerifiedOpportunity(opportunity: Opportunity): boolean {
  const policy = PROFILE_CHECKED_ELIGIBILITY_POLICY || 'profile_checked_v1';
  return opportunity.eligibilityPolicy === policy
    && opportunity.eligibilityStatus === 'matched';
}
