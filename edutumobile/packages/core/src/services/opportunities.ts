import AsyncStorage from '@react-native-async-storage/async-storage';
import { writeBoundedCache, readBoundedCache } from './boundedCache';
import { SupabaseClient } from '@supabase/supabase-js';
import {
  MatchReason,
  Opportunity,
  OpportunityDifficulty,
  OpportunityTrust,
  DeadlineConfidence,
  OpportunityEligibilityStatus,
} from '../types/opportunity';
import { toSafeUUID } from '../utils/auth';
import { isVerifiedOpportunity } from '../utils/eligibility';
import { categorizeOpportunity } from './opportunityCategorization';

const FEED_FRESH_MS = 30_000;
const MAX_FEED_REQUESTS = 12;
const FEED_TIMEOUT_MS = 18000;
const FEED_TOTAL_BUDGET_MS = 20000;
const SEARCH_TIMEOUT_MS = 6000;
const profileRevisions = new Map<string, number>();
const profileListeners = new Set<(userId: string) => void>();

export function subscribeProfileRecommendations(listener: (userId: string) => void) {
  profileListeners.add(listener);
  return () => { profileListeners.delete(listener); };
}

export function invalidateProfileRecommendations(userId: string) {
  profileRevisions.set(userId, (profileRevisions.get(userId) ?? 0) + 1);
  void persistOpportunitiesSnapshot([], userId);
  feedRequests = new WeakMap();
  profileListeners.forEach(listener => listener(userId));
}

const memorySnapshots = new Map<string, Opportunity[]>();

export function getMemoryOpportunitiesSnapshot(userId?: string): Opportunity[] {
  const rows = memorySnapshots.get(getCacheKey(userId)) ?? [];
  return sanitizeCachedRows(rows, userId);
}

function rememberSnapshot(rows: Opportunity[], userId?: string): void {
  const key = getCacheKey(userId);
  memorySnapshots.delete(key);
  memorySnapshots.set(key, rows.slice(0, 40));
  if (memorySnapshots.size > 1) memorySnapshots.delete(memorySnapshots.keys().next().value!);
}
interface FeedRequest {
  promise: Promise<Opportunity[]>;
  expiresAt: number;
}
// Keep accounts, profile inputs and exclusions separate. Concurrent screens
// share one request; quick navigation reuses its result for just 30 seconds.
let feedRequests = new WeakMap<SupabaseClient, Map<string, FeedRequest>>();
const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL || 'https://backend.edutu.org';
const OPPORTUNITIES_CACHE_KEY = 'edutu_opportunities_cache';
const OPPORTUNITY_DETAIL_CACHE_PREFIX = 'edutu_opportunity_detail:';

interface FetchOptions {
  supabase: SupabaseClient;
  signal?: AbortSignal;
  force?: boolean;
  userId?: string;
  getAuthToken?: () => Promise<string | null | undefined>;
  profileOverride?: Record<string, unknown> | null;
  /** Opportunity ids the user dismissed — excluded server-side (and locally on fallback). */
  excludeOpportunityIds?: string[];
  onSyncSnapshot?: (opportunities: Opportunity[]) => Promise<void>;
  onUpdateN8n?: (opportunities: Opportunity[], userId: string) => Promise<void>;
}

export interface SearchOpportunitiesOptions {
  signal?: AbortSignal;
  limit?: number;
  offset?: number;
  mode?: 'lexical' | 'hybrid';
}

function getCacheKey(userId?: string): string {
  return `${OPPORTUNITIES_CACHE_KEY}:${userId || 'guest'}`;
}

function sanitizeCachedRows(rows: Opportunity[], userId?: string): Opportunity[] {
  if (!userId) return rows;
  return rows.map((row) => {
    const { eligibilityPolicy: _policy, eligibilityStatus: _status, ...browseRow } = row;
    const sanitized = { ...browseRow, eligibilityStatus: 'unknown' as const } as Opportunity;
    if ('eligibilityPolicy' in row) sanitized.eligibilityPolicy = undefined;
    return sanitized;
  });
}

function getUserLookupIds(userId: string): string[] {
  return Array.from(new Set([userId, toSafeUUID(userId)]));
}

function preferCurrentUserRow<T extends { user_id?: string | null }>(rows: T[] | null | undefined, userId: string): T | null {
  if (!rows?.length) {
    return null;
  }

  return rows.find(row => row.user_id === userId) || rows[0];
}

export async function getCachedOpportunitiesSnapshot(userId?: string): Promise<Opportunity[]> {
  const memory = memorySnapshots.get(getCacheKey(userId));
  if (memory) return sanitizeCachedRows(memory, userId);
  try {
    const managed = await readBoundedCache<Opportunity[]>(`${getCacheKey(userId)}:v2`);
    const refreshed = memorySnapshots.get(getCacheKey(userId));
    if (refreshed) return sanitizeCachedRows(refreshed, userId);
    if (Array.isArray(managed)) {
      rememberSnapshot(sanitizeCachedRows(managed, userId), userId);
      return getMemoryOpportunitiesSnapshot(userId);
    }
    // One-time migration of pre-budget snapshots. Never parse huge legacy blobs.
    const raw = await AsyncStorage.getItem(getCacheKey(userId));
    if (!raw) {
      return [];
    }
    if (raw.length > 256 * 1024) {
      await AsyncStorage.removeItem(getCacheKey(userId));
      return [];
    }

    const parsed = JSON.parse(raw) as Opportunity[];
    // A network response may have arrived while the disk read was pending.
    if (memorySnapshots.has(getCacheKey(userId))) return getMemoryOpportunitiesSnapshot(userId);
    if (Array.isArray(parsed)) {
      const bounded = sanitizeCachedRows(parsed.slice(0, 40), userId);
      rememberSnapshot(bounded, userId);
      void writeBoundedCache(`${getCacheKey(userId)}:v2`, bounded)
        .then(async written => {
          if (written) await AsyncStorage.removeItem(getCacheKey(userId));
        })
        .catch(() => undefined);
      return bounded;
    }
    return [];
  } catch {
    return [];
  }
}

async function persistOpportunitiesSnapshot(opportunities: Opportunity[], userId?: string): Promise<void> {
  rememberSnapshot(opportunities, userId);
  try {
    await writeBoundedCache(`${getCacheKey(userId)}:v2`, opportunities.slice(0, 40));
  } catch {
    // Ignore cache persistence failures.
  }
}

function getDetailCacheKey(id: string): string {
  return `${OPPORTUNITY_DETAIL_CACHE_PREFIX}${id}`;
}

/**
 * Read a previously-fetched full opportunity record from the persistent
 * per-id detail cache. This is what lets the detail screen paint instantly —
 * and survive a slow/offline network — even when the opportunity was NOT part
 * of the last-loaded list snapshot (e.g. opened from a deep link, push
 * notification, home widget, or a search result outside the main feed).
 */
export async function getCachedOpportunity(id: string): Promise<Opportunity | null> {
  if (!id) return null;
  try {
    const parsed = await readBoundedCache<Opportunity>(getDetailCacheKey(id));
    return parsed && parsed.id ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Search the complete active catalogue, rather than only the recommendations
 * already painted in the feed. The backend owns typo tolerance and semantic
 * matching; callers can fall back to their local snapshot when this public
 * endpoint is unavailable.
 */
export async function searchOpportunities(
  term: string,
  options: SearchOpportunitiesOptions = {},
): Promise<Opportunity[]> {
  const trimmed = term.trim();
  if (trimmed.length < 2 || !API_BASE_URL) {
    return [];
  }

  const params = new URLSearchParams({
    q: trimmed,
    limit: String(Math.min(Math.max(options.limit ?? 60, 1), 60)),
    offset: String(Math.min(Math.max(options.offset ?? 0, 0), 480)),
  });
  if (options.mode) params.set('mode', options.mode);

  const response = await fetchWithTimeout(`${API_BASE_URL}/opportunities/search?${params.toString()}`, SEARCH_TIMEOUT_MS, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: options.signal,
  });

  if (!response.ok) {
    throw new Error(`Opportunity search failed (${response.status})`);
  }

  const payload = await response.json();
  const rows = Array.isArray(payload) ? payload : payload?.opportunities;
  return Array.isArray(rows) ? rows.map((row: any) => normaliseOpportunity(row)) : [];
}

async function persistOpportunityDetail(opportunity: Opportunity): Promise<void> {
  if (!opportunity?.id) return;
  try {
    await writeBoundedCache(getDetailCacheKey(opportunity.id), opportunity, 7 * 86400000);
  } catch {
    // Best-effort cache; ignore write failures.
  }
}

/**
 * Drop a stale per-id detail cache entry — used when a source definitively
 * reports the record no longer exists so it can't be resurrected offline.
 */
export async function removeCachedOpportunity(id: string): Promise<void> {
  if (!id) return;
  try {
    await AsyncStorage.removeItem(getDetailCacheKey(id));
  } catch {
    // Best-effort cache; ignore removal failures.
  }
}

async function syncExternalSnapshot(
  onSyncSnapshot: FetchOptions['onSyncSnapshot'],
  opportunities: Opportunity[],
): Promise<void> {
  if (!onSyncSnapshot) {
    return;
  }

  void onSyncSnapshot(opportunities).catch(() => {
    // Widget/feed snapshots should not block opportunity loading.
  });
}

/**
 * Forward-compat coercion: recommendation endpoints historically returned
 * `match_reasons` as plain strings, but newer engine responses may send
 * `{ kind, label, points }` objects. Always surface plain labels for UI lists.
 */
function toReasonLabels(value: any): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item: any) => {
      if (typeof item === 'string') {
        return item;
      }
      if (item && typeof item === 'object' && typeof item.label === 'string') {
        return item.label;
      }
      return null;
    })
    .filter((label: string | null): label is string => Boolean(label));
}

function toReasonDetails(value: any): MatchReason[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((item: any) => item && typeof item === 'object' && typeof item.label === 'string')
    .map((item: any) => ({
      kind: (item.kind || 'interest') as MatchReason['kind'],
      label: item.label,
      points: typeof item.points === 'number' ? item.points : 0,
    }));
}

// Application fee is persisted as `metadata.application_fee` (snake_case). Only
// surface what the data explicitly states — `is_free` when a real boolean,
// `amount` when a real number — otherwise null so the UI renders nothing rather
// than guessing whether an opportunity is free.
function toApplicationFee(value: any): Opportunity['applicationFee'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const isFree = typeof value.is_free === 'boolean' ? value.is_free : null;
  const amount =
    typeof value.amount === 'number' && Number.isFinite(value.amount)
      ? value.amount
      : null;
  const currency =
    typeof value.currency === 'string' && value.currency.trim()
      ? value.currency.trim()
      : null;
  if (isFree === null && amount === null) {
    return null;
  }
  return { isFree, amount, currency };
}

/** Numeric score or undefined — never coerces a missing field into 0. */
function toOptionalScore(value: any): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function normaliseOpportunity(row: any): Opportunity {
  const meta = row.metadata || {};
  const shareCard = meta.share_card || {};
  const canonicalCategory = categorizeOpportunity(row);
  const rawReasons = row.matchReasons ?? row.match_reasons ?? [];
  const rawRisks = row.matchRisks ?? row.match_risks ?? [];
  // Prefer the explicit additive field; fall back to object-shaped match_reasons.
  const rawReasonDetails = row.match_reason_details ?? row.matchReasonDetails;
  const matchReasonDetails = toReasonDetails(
    Array.isArray(rawReasonDetails) ? rawReasonDetails : rawReasons,
  );
  // Split the image sources so we can tell a real scraped image apart from the
  // generated share-card fallback (see `imageIsShareCard` below).
  const scrapedImage = row.image_url || row.imageUrl || null;
  const shareCardUrl =
    row.share_image_url || row.shareImageUrl || shareCard.url || null;
  return {
    id: row.id,
    title: row.title,
    organization: row.organization || row.provider || row.fundingType || row.category || 'Community Provider',
    category: row.category || 'General',
    canonicalCategory,
    location: row.location || row.targetRegion || (row.is_remote || row.isRemote ? 'Remote' : 'Worldwide'),
    description: row.description || 'No description provided.',
    deadline: row.close_date || row.deadline || null,
    openDate: row.open_date || row.openDate || null,
    // No scraped image → fall back to the generated branded share card so
    // feed cards never render imageless. We remember which branch won
    // (`imageIsShareCard`) because the share card bakes the title into the art,
    // and title-overlaying consumers need to suppress their own title then.
    image: scrapedImage || shareCardUrl,
    imageIsShareCard: !scrapedImage && !!shareCardUrl,
    requirements: row.requirements?.length
      ? row.requirements
      : (meta.requirements ?? (row.eligibilityCriteria ? [row.eligibilityCriteria] : [])),
    benefits: row.benefits?.length ? row.benefits : (meta.benefits ?? []),
    applicationProcess: row.application_process?.length ? row.application_process : (meta.application_process ?? []),
    applyUrl: row.application_url || row.external_url || row.applyUrl || null,
    shareImageUrl: shareCardUrl,
    lastUpdated: row.updated_at,
    match: row.match || 0,
    // Optional by contract: undefined (not 0) when the server didn't send it,
    // so consumers can fall back to `match` instead of reading a real zero.
    matchFit: toOptionalScore(row.matchFit ?? row.match_fit),
    difficulty: (row.difficulty as OpportunityDifficulty) || 'Medium',
    featured: row.is_featured || row.isFeatured || false,
    aiSummary: row.aiSummary || row.ai_summary || row.refined_summary || null,
    matchReasons: toReasonLabels(rawReasons),
    matchRisks: toReasonLabels(rawRisks),
    matchReasonDetails: matchReasonDetails.length > 0 ? matchReasonDetails : undefined,
    aiTags: row.aiTags || row.ai_tags || row.tags || [],
    stipend: row.stipend || null,
    currency: row.currency || null,
    applicationFee: toApplicationFee(meta.application_fee ?? meta.applicationFee),
    eligibility: row.eligibility || meta.eligibility || {},
    eligibilityStatus: normaliseEligibilityStatus(row.eligibility_status ?? row.eligibilityStatus),
    eligibilityPolicy: typeof (row.eligibility_policy ?? row.eligibilityPolicy) === 'string'
      ? (row.eligibility_policy ?? row.eligibilityPolicy)
      : undefined,
    roadmap: row.roadmap || meta.roadmap || [],
    tags: row.tags || [],
    trust: deriveTrust(row, meta),
  };
}

function normaliseEligibilityStatus(value: unknown): OpportunityEligibilityStatus | undefined {
  return value === 'matched' || value === 'unknown' || value === 'ineligible'
    ? value
    : undefined;
}

export { isVerifiedOpportunity } from '../utils/eligibility';

/**
 * The client cannot establish eligibility. Citizenship versus residence,
 * gender, uncovered rules, and source-specific requirements belong to the
 * backend verifier. A direct/offline catalog row is therefore unknown until
 * the profile-checked recommendation response supplies a verdict.
 */
function localEligibilityStatus(): OpportunityEligibilityStatus {
  return 'unknown';
}

function recommendationRows(payload: any, userScoped: boolean): Opportunity[] {
  const policy = payload?.eligibility_policy ?? payload?.eligibilityPolicy;
  // A signed-in response is personalized by definition. If the server omits
  // the version marker, fail closed for personalized surfaces and let the
  // explicit catalog remain available separately.
  const strict = userScoped;
  const rows = Array.isArray(payload?.opportunities) ? payload.opportunities : [];
  return rows.map((row: any) => normaliseOpportunity({
    ...row,
    ...(strict ? {
      eligibility_policy: policy,
      eligibility_status: normaliseEligibilityStatus(row?.eligibility_status ?? row?.eligibilityStatus) ?? 'unknown',
    } : {}),
  }));
}

function normaliseDeadlineConfidence(value: any): DeadlineConfidence | null {
  return value === 'explicit' || value === 'inferred' || value === 'rolling' || value === 'unknown'
    ? value
    : null;
}

/**
 * Trust signals, from either the public API's curated `trust` block or — on the
 * direct-Supabase read path where metadata is still present — the raw columns.
 */
function deriveTrust(row: any, meta: any): OpportunityTrust | null {
  if (row.trust && typeof row.trust === 'object') {
    return {
      verificationStatus:
        typeof row.trust.verificationStatus === 'string'
          ? row.trust.verificationStatus
          : 'unverified',
      lastVerifiedAt: typeof row.trust.lastVerifiedAt === 'string' ? row.trust.lastVerifiedAt : null,
      deadlineConfidence: normaliseDeadlineConfidence(row.trust.deadlineConfidence),
      deadlineNeedsReview: row.trust.deadlineNeedsReview === true,
      verificationMethod:
        typeof row.trust.verificationMethod === 'string' ? row.trust.verificationMethod : null,
      sourceDomain: typeof row.trust.sourceDomain === 'string' ? row.trust.sourceDomain : null,
    };
  }
  const verificationStatus = row.verification_status ?? row.verificationStatus;
  const lastVerifiedAt = row.last_verified_at ?? row.lastVerifiedAt ?? null;
  const confidence = meta?.deadline_confidence;
  // Nothing to say if none of these signals are present.
  if (verificationStatus == null && lastVerifiedAt == null && confidence == null) {
    return null;
  }
  return {
    verificationStatus:
      typeof verificationStatus === 'string' ? verificationStatus : 'unverified',
    lastVerifiedAt: typeof lastVerifiedAt === 'string' ? lastVerifiedAt : null,
    deadlineConfidence: normaliseDeadlineConfidence(confidence),
    deadlineNeedsReview: meta?.deadline_needs_review === true,
    verificationMethod:
      typeof meta?.verification_method === 'string' ? meta.verification_method : null,
    sourceDomain: opportunitySourceDomain(row),
  };
}

function opportunitySourceDomain(row: any): string | null {
  const candidates = [
    row.source_url,
    row.sourceUrl,
    row.canonical_url,
    row.canonicalUrl,
    row.application_url,
    row.applicationUrl,
    row.apply_url,
    row.applyUrl,
  ];
  for (const value of candidates) {
    if (typeof value !== 'string' || !value.trim()) continue;
    try {
      return new URL(value).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      // Try the next public URL rather than inventing source evidence.
    }
  }
  return null;
}

function normaliseProfileInput(profile: Record<string, any> | null | undefined) {
  if (!profile) {
    return null;
  }

  const interests = Array.isArray(profile.interests) ? profile.interests : [];
  const ambitions = Array.isArray(profile.ambitions) ? profile.ambitions : [];
  const skills = Array.isArray(profile.skills) ? profile.skills : [];

  return {
    ...profile,
    interests,
    ambitions,
    skills,
    country: profile.country || profile.countryCode || '',
    age: profile.age,
    dateOfBirth: profile.dateOfBirth || profile.date_of_birth,
    degree: profile.degree || profile.degreeLevel || profile.educationLevel,
    field_of_study:
      profile.field_of_study ||
      profile.fieldOfStudy ||
      profile.courseOfStudy ||
      profile.major ||
      '',
  };
}

function buildOpportunityContext(opportunity: any): string {
  return [
    opportunity.title,
    opportunity.organization,
    opportunity.category,
    opportunity.location,
    opportunity.aiSummary,
    opportunity.description,
    ...(opportunity.requirements || []),
    ...(opportunity.benefits || []),
    ...(opportunity.applicationProcess || opportunity.application_process || []),
    ...(opportunity.aiTags || opportunity.ai_tags || []),
    ...(opportunity.tags || []),
    ...(opportunity.skills || []),
    ...(opportunity.roadmap || []).map((step: any) => `${step?.title || ''} ${step?.description || ''}`),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

export interface MatchResult {
  score: number;
  reasons: MatchReason[];
  risks: string[];
}

/**
 * Pure scoring: given a (normalised) profile and an opportunity row, returns the
 * match score together with plain-English reasons and any risks worth flagging.
 * Does NOT mutate the opportunity — callers assign the results explicitly.
 */
export function evaluateMatch(profile: any, opportunity: any): MatchResult {
  const reasons: MatchReason[] = [];
  const risks: string[] = [];

  if (!profile) {
    return { score: 0, reasons, risks };
  }

  let score = 0;
  let criteriaCount = 0;
  const eligibility = opportunity.eligibility || {};
  const oppSearchText = buildOpportunityContext(opportunity);

  // 1. Field of Study / Major Match
  if (profile.field_of_study) {
    criteriaCount++;
    const userField = profile.field_of_study.toLowerCase();
    const oppField = eligibility.major?.toLowerCase();

    if (oppField && userField === oppField) {
      score += 1.5;
      reasons.push({ kind: 'field', label: `Fits your field, ${profile.field_of_study}`, points: 1.5 });
    } else if (oppSearchText.includes(userField)) {
      score += 1.0;
      reasons.push({ kind: 'field', label: `Related to your field, ${profile.field_of_study}`, points: 1.0 });
    }
  }

  // 2. Skills Overlap
  if (profile.skills && Array.isArray(profile.skills) && profile.skills.length > 0) {
    criteriaCount++;
    let hitCount = 0;
    const matchedSkills: string[] = [];
    profile.skills.forEach((skill: string) => {
      if (oppSearchText.includes(skill.toLowerCase())) {
        hitCount++;
        matchedSkills.push(skill);
      }
    });
    const points = Math.min(1.5, hitCount / Math.max(1, profile.skills.length / 2));
    score += points;
    if (matchedSkills.length > 0) {
      reasons.push({
        kind: 'experience',
        label: `Uses your skills: ${matchedSkills.slice(0, 2).join(', ')}`,
        points,
      });
    }
  }

  // 3. Interests Overlap
  if (profile.interests && Array.isArray(profile.interests) && profile.interests.length > 0) {
    criteriaCount++;
    let hitCount = 0;
    const matchedInterests: string[] = [];
    profile.interests.forEach((interest: string) => {
      if (oppSearchText.includes(interest.toLowerCase())) {
        hitCount++;
        matchedInterests.push(interest);
      }
    });
    const points = Math.min(1.0, hitCount / Math.max(1, profile.interests.length / 2));
    score += points;
    if (matchedInterests.length > 0) {
      reasons.push({
        kind: 'interest',
        label: `Matches your interest in ${matchedInterests[0]}`,
        points,
      });
    }
  }

  // 4. Ambition / goal alignment
  if (profile.ambitions && Array.isArray(profile.ambitions) && profile.ambitions.length > 0) {
    criteriaCount++;
    let hitCount = 0;
    const matchedGoals: string[] = [];
    profile.ambitions.forEach((ambition: string) => {
      if (oppSearchText.includes(ambition.toLowerCase())) {
        hitCount++;
        matchedGoals.push(ambition);
      }
    });
    const points = Math.min(1.0, hitCount / Math.max(1, profile.ambitions.length));
    score += points;
    if (matchedGoals.length > 0) {
      reasons.push({ kind: 'goal', label: `Supports your goal: ${matchedGoals[0]}`, points });
    }
  }

  // 5. Country Match (Strict Filter)
  if (eligibility.countries && Array.isArray(eligibility.countries) && eligibility.countries.length > 0) {
    criteriaCount++;
    const countries = eligibility.countries.map((c: string) => c.toLowerCase());

    if (profile.country) {
      if (countries.includes(profile.country.toLowerCase())) {
        score += 1.0;
        reasons.push({ kind: 'location', label: `Open to your country, ${profile.country}`, points: 1.0 });
      } else {
        risks.push(`May not be open to applicants from ${profile.country}`);
        return { score: 0, reasons, risks };
      }
    } else {
      // User has no country set, apply a partial penalty
      score += 0.3;
      risks.push('Confirm this opportunity is open in your country');
    }
  } else {
    // Open to all countries
    criteriaCount++;
    score += 0.5;
  }

  if (profile.preferredRegions && profile.preferredRegions.length > 0) {
    criteriaCount++;
    let hitCount = 0;
    const matchedRegions: string[] = [];
    profile.preferredRegions.forEach((region: string) => {
      if (oppSearchText.includes(region.toLowerCase()) || opportunity.location?.toLowerCase().includes(region.toLowerCase())) {
        hitCount++;
        matchedRegions.push(region);
      }
    });
    const points = Math.min(1.0, hitCount);
    score += points;
    if (matchedRegions.length > 0) {
      reasons.push({ kind: 'location', label: `Open to your region, ${matchedRegions[0]}`, points });
    }
  }

  // Remote Only preference
  if (profile.remoteOnly) {
    criteriaCount++;
    if (opportunity.location?.toLowerCase().includes('remote') || opportunity.is_remote) {
      score += 1.5;
      reasons.push({ kind: 'remote', label: 'Remote — open to applicants anywhere', points: 1.5 });
    } else {
      risks.push('Not a remote opportunity');
      return { score: 0, reasons, risks };
    }
  }

  // 6. Deadline urgency bonus (opportunities with closer deadlines get a slight boost)
  if (opportunity.deadline || opportunity.close_date) {
    const deadline = new Date(opportunity.deadline || opportunity.close_date);
    const now = new Date();
    const daysUntil = Math.ceil((deadline.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    if (daysUntil > 0 && daysUntil <= 30) {
      score += 0.3;
    }
    if (daysUntil >= 0 && daysUntil <= 3) {
      risks.push('Deadline is very close — apply soon');
    }
  }

  // 7. Featured bonus
  if (opportunity.is_featured || opportunity.featured) {
    score += 0.2;
  }

  // Difficulty vs experience level risk (informational, does not affect score)
  const difficulty = (opportunity.difficulty || '').toString().toLowerCase();
  const level = (profile.experienceLevel || profile.level || '').toString().toLowerCase();
  if (difficulty === 'hard' && /beginner|entry|student|junior/.test(level)) {
    risks.push('This is an advanced opportunity for your level');
  }

  // If no criteria could be evaluated, assign a low baseline score
  if (criteriaCount === 0) {
    return { score: 15, reasons, risks };
  }

  const maxPossibleScore = 9.5;
  const normalizedPercentage = (score / Math.min(criteriaCount * 1.5, maxPossibleScore)) * 100;

  const finalScore = Math.min(100, Math.round(normalizedPercentage));

  return { score: finalScore, reasons, risks };
}

/**
 * Clerk hands back null while a session is still hydrating or a token is
 * mid-refresh — a transient state, not "signed out". Retrying briefly keeps a
 * signed-in user on the authenticated feed instead of silently demoting them
 * to anonymous scoring on cold starts.
 */
const AUTH_TOKEN_RETRY_DELAYS_MS = [250, 750];

async function resolveAuthToken(
  getAuthToken: () => Promise<string | null | undefined>,
  signal?: AbortSignal,
): Promise<string | null> {
  for (let attempt = 0; attempt <= AUTH_TOKEN_RETRY_DELAYS_MS.length; attempt += 1) {
    if (signal?.aborted) return null;
    const token = await getAuthToken();
    if (token) return token;
    const delay = AUTH_TOKEN_RETRY_DELAYS_MS[attempt];
    if (delay === undefined) break;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  return null;
}

export async function fetchOpportunities(options: FetchOptions): Promise<Opportunity[]> {
  const revision = profileRevisions.get(options.userId ?? '');
  let request: Promise<Opportunity[]>;
  // A caller-owned AbortSignal must never cancel another screen's request.
  if (options.signal) {
    request = loadOpportunities(options);
  } else {
    let entries = feedRequests.get(options.supabase);
    if (!entries) {
      entries = new Map();
      feedRequests.set(options.supabase, entries);
    }
    const key = JSON.stringify([
      options.userId || 'guest',
      Boolean(options.getAuthToken),
      options.profileOverride ?? null,
      [...new Set(options.excludeOpportunityIds ?? [])].sort(),
    ]);
    const now = Date.now();
    for (const [entryKey, entry] of entries) {
      if (entry.expiresAt <= now) entries.delete(entryKey);
    }
    const existing = entries.get(key);
    if (!options.force && existing) {
      request = existing.promise;
    } else {
      request = loadOpportunities(options);
      // A stalled request must not trap every later screen on the same promise.
      const entry: FeedRequest = { promise: request, expiresAt: now + FEED_FRESH_MS };
      entries.set(key, entry);
      if (entries.size > MAX_FEED_REQUESTS) {
        entries.delete(entries.keys().next().value!);
      }
      const currentEntries = entries;
      void request.then((rows) => {
        if (currentEntries.get(key) !== entry) return;
        if (rows.length === 0) currentEntries.delete(key);
        else entry.expiresAt = Date.now() + FEED_FRESH_MS;
      }, () => {
        if (currentEntries.get(key) === entry) currentEntries.delete(key);
      });
    }
  }
  const opportunities = await request;
  if (revision !== profileRevisions.get(options.userId ?? '')) return [];
  // Each consumer still gets its own widget callback, including cache hits.
  // Widgets and background surfaces are personalized surfaces too. Do not
  // write an unknown or ineligible row into their snapshot.
  void syncExternalSnapshot(
    options.onSyncSnapshot,
    opportunities.filter(isVerifiedOpportunity),
  );
  return opportunities;
}

async function loadOpportunities(options: FetchOptions): Promise<Opportunity[]> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (options.signal?.aborted) throw new Error('Opportunity request cancelled');
  options.signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, FEED_TOTAL_BUDGET_MS);
  let onAbort: () => void = () => {};
  const stopped = new Promise<Opportunity[]>((resolve, reject) => {
    onAbort = () => {
      const cached = getMemoryOpportunitiesSnapshot(options.userId);
      if (!options.signal?.aborted && cached.length > 0) {
        const excluded = new Set(options.excludeOpportunityIds ?? []);
        resolve(cached.filter(row => !excluded.has(row.id)));
      } else {
        reject(new Error(options.signal?.aborted
          ? 'Opportunity request cancelled'
          : 'Opportunities are taking too long to load. Please try again.'));
      }
    };
    controller.signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([loadOpportunitySources(options, controller.signal), stopped]);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', cancel);
    controller.signal.removeEventListener('abort', onAbort);
  }
}

async function loadOpportunitySources(options: FetchOptions, signal: AbortSignal): Promise<Opportunity[]> {
  const { supabase, userId, getAuthToken, profileOverride, excludeOpportunityIds } = options;
  const revision = profileRevisions.get(userId ?? '');
  const checkActive = () => {
    if (signal.aborted || revision !== profileRevisions.get(userId ?? '')) throw new Error('Opportunity request ended');
  };
  const hasExclusions = Array.isArray(excludeOpportunityIds) && excludeOpportunityIds.length > 0;

  // Prefer the authenticated backend. It can use server-side profile data,
  // preferences, goals, dismiss signals, and AI reranking consistently.
  const isLocalhost = API_BASE_URL.includes('localhost') || API_BASE_URL.includes('127.0.0.1');
  const shouldSkipApi = isLocalhost && typeof window !== 'undefined' && !window.location; // Simple mobile detection fallback

  if (API_BASE_URL && !shouldSkipApi && userId && getAuthToken) {
    try {
      const token = await resolveAuthToken(getAuthToken, signal);
      checkActive();
      if (token) {
        const response = await fetchWithTimeout(`${API_BASE_URL}/opportunities/recommendations`, FEED_TIMEOUT_MS, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            // A phone never renders a thousand cards at once. Keeping this
            // bounded cuts response size, JSON parsing and cache writes on
            // low/mid-range Android devices without affecting discovery.
            limit: 40,
            minMatchScore: 0,
            ...(hasExclusions ? { excludeOpportunityIds } : {}),
          }),
          signal,
        });

        if (response.ok) {
          const payload = await response.json();
          checkActive();
          const apiOpportunities = recommendationRows(payload, true);
          // A successful personalized response is authoritative, including
          // an empty result. Clear the old snapshot so a stale match cannot
          // reappear after the profile, dismissals, or eligibility changed.
          void persistOpportunitiesSnapshot(apiOpportunities, userId);
          return apiOpportunities;
        }
      }
    } catch (networkError) {
      if (__DEV__ && !signal.aborted) {
        console.warn('Authenticated recommendations failed, falling back to local matching:', networkError);
      }
    }
  }

  // Preserve a signed-in user's cached ranking when authentication or the API
  // is unavailable, before starting slower fallback profile/catalog requests.
  // A signed-in user must never be scored anonymously. The public endpoint
  // ranks without their signals, dismissals or server-side profile, so its
  // scores sit on a different scale — swapping between the two mid-session is
  // what made Best Shots appear on one launch and vanish on the next. Their
  // last real feed is the stable answer; only a user with no cache at all
  // falls through (an anonymous feed still beats an empty screen).
  checkActive();
  if (userId) {
    const cached = await getCachedOpportunitiesSnapshot(userId);
    checkActive();
    if (cached.length > 0) {
      const excluded = new Set(excludeOpportunityIds ?? []);
      return cached.filter((row) => !excluded.has(row.id));
    }
  }

  // Only the fallback needs client-side profile reads. The authenticated
  // endpoint above resolves the profile itself, so these must not delay it.
  let profile: any = normaliseProfileInput(profileOverride);
  if (userId) {
    try {
      const lookupIds = getUserLookupIds(userId);
      const profileQuery = supabase.from('profiles').select('*').in('user_id', lookupIds);
      const preferencesQuery = supabase.from('user_opportunity_preferences').select('*').in('user_id', lookupIds);
      const [profileResult, prefsResult] = await Promise.all([
        profileQuery.abortSignal?.(signal) ?? profileQuery,
        preferencesQuery.abortSignal?.(signal) ?? preferencesQuery,
      ]);

      const profData = preferCurrentUserRow(profileResult.data, userId) || {};
      const prefData = preferCurrentUserRow(prefsResult.data, userId) || {};
      const storedPrefs = (profData as any).preferences || {};

      profile = normaliseProfileInput({
        ...profileOverride,
        ...profData,
        ...storedPrefs,
        interests: [
          ...(storedPrefs.interests || []),
          ...(profData.interests || []),
          ...(prefData.preferred_categories || [])
        ],
        ambitions: storedPrefs.ambitions || profData.ambitions || [],
        skills: [...(storedPrefs.skills || []), ...(profData.skills || []), ...(prefData.preferred_skills || [])],
        preferredRegions: prefData.preferred_regions || [],
        remoteOnly: prefData.remote_only || false,
      });
    } catch (e) {
      if (__DEV__) {
        console.warn('Failed to fetch user profile/preferences for matching:', e);
      }
    }
  }

  checkActive();
  // This endpoint has no Clerk context and therefore cannot apply server-side
  // profile, dismissal, preference, or eligibility checks for a signed-in
  // member. It is guest discovery only.
  if (API_BASE_URL && !shouldSkipApi && !userId) {
    try {
      const response = await fetchWithTimeout(`${API_BASE_URL}/opportunities/recommendations/query`, FEED_TIMEOUT_MS, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          profile,
          limit: 40,
          // Never floor by score here: the prod heuristic engine's base score
          // is 20, so any positive threshold can blank the whole guest feed.
          minMatchScore: 0,
          ...(hasExclusions ? { excludeOpportunityIds } : {}),
        }),
        signal,
      });

      if (response.ok) {
        const payload = await response.json();
        checkActive();
        const apiOpportunities = recommendationRows(payload, false);
        if (apiOpportunities.length > 0) {
          void persistOpportunitiesSnapshot(apiOpportunities, userId);
          return apiOpportunities;
        }
      }
    } catch (networkError) {
      // Fallback silently to Supabase if API is down
      if (__DEV__) {
        if (isLocalhost) {
          console.log('Local API not reachable, using direct Supabase connection');
        } else {
          console.warn('API fetch failed, falling back to direct Supabase query:', networkError);
        }
      }
    }
  }

  checkActive();
  if (!userId) {
    const cached = await getCachedOpportunitiesSnapshot();
    checkActive();
    if (cached.length > 0) {
      const excluded = new Set(excludeOpportunityIds ?? []);
      return cached.filter(row => !excluded.has(row.id));
    }
  }

  const catalogueQuery = supabase
    .from('opportunities')
    .select('*')
    .eq('status', 'active')
    .order('created_at', { ascending: false })
    .limit(40);

  const { data: opps, error: oppError } = await (catalogueQuery.abortSignal?.(signal) ?? catalogueQuery);
  checkActive();

  if (oppError) throw oppError;

  const excludedSet = new Set(excludeOpportunityIds ?? []);

  // LOCKED SEMANTICS — OFFLINE-ONLY SCORING BELOW.
  // The local evaluateMatch (including its hard-zero country / remote-only
  // rules) only ever runs on this Supabase/offline fallback path. Server
  // recommendation responses flow through normaliseOpportunity untouched and
  // must NEVER be re-scored or filtered by this local heuristic.
  let normalised = (opps || [])
    .filter((row: any) => !excludedSet.has(row.id))
    .map(row => {
    const opt = normaliseOpportunity(row);
    const result = evaluateMatch(profile, row);
    if (userId) {
      opt.eligibilityStatus = localEligibilityStatus();
    }
    opt.match = result.score;
    // No behavioral term exists on this path, so fit == match by construction.
    opt.matchFit = result.score;
    // Prefer server-provided reasons; only fall back to local evaluation when
    // the row didn't already carry any.
    if (!opt.matchReasons || opt.matchReasons.length === 0) {
      opt.matchReasons = result.reasons.map(r => r.label);
      opt.matchReasonDetails = result.reasons;
    }
    if (!opt.matchRisks || opt.matchRisks.length === 0) {
      opt.matchRisks = result.risks;
    }
    return opt;
  });

  // Sort by match score if we have a profile to match against
  if (userId) {
    normalised.sort((a, b) => (b.match || 0) - (a.match || 0));
  }

  void persistOpportunitiesSnapshot(normalised, userId);

  return normalised;
}

const FEATURED_CACHE_KEY = 'edutu_featured_opportunities_cache';
const MANAGED_FEATURED_CACHE_KEY = `${FEATURED_CACHE_KEY}:v2`;

/**
 * Editorially featured opportunities.
 *
 * Its own endpoint on purpose. The home rail used to filter `featured` out of
 * the personalized recommendations feed, which quietly conflated two different
 * questions: "what did the team spotlight" and "what is this user competitive
 * for". A featured item outside the user's ranked candidate window simply
 * never appeared, and the section emptied with no visible cause.
 *
 * Never throws: an unreachable endpoint yields the last known rail, then an
 * empty one. A missing spotlight is a non-event; a crashed home screen isn't.
 */
export async function fetchFeaturedOpportunities(limit = 10): Promise<Opportunity[]> {
  if (!API_BASE_URL) return [];
  const pageSize = Math.min(40, Math.max(1, Math.trunc(limit) || 10));

  try {
    const response = await fetchWithTimeout(
      `${API_BASE_URL}/opportunities/featured?limit=${pageSize}`,
      8000
    );
    if (response.ok) {
      const payload = await response.json();
      const rows = Array.isArray(payload) ? payload : (payload?.opportunities ?? []);
      const featured = Array.isArray(rows)
        ? rows.slice(0, pageSize).map((row: any) => normaliseOpportunity(row))
        : [];
      // Cached so a cold start paints the rail before the network answers —
      // the same reason the main feed keeps a snapshot.
      void writeBoundedCache(MANAGED_FEATURED_CACHE_KEY, featured)
        .then(async written => {
          if (written) await AsyncStorage.removeItem(FEATURED_CACHE_KEY);
        })
        .catch(() => undefined);
      return featured;
    }
  } catch {
    // Fall through to the cached rail.
  }

  return (await getCachedFeaturedOpportunities()).slice(0, pageSize);
}

export async function getCachedFeaturedOpportunities(): Promise<Opportunity[]> {
  try {
    const cached = await readBoundedCache<Opportunity[]>(MANAGED_FEATURED_CACHE_KEY);
    if (Array.isArray(cached)) return cached;
    const raw = await AsyncStorage.getItem(FEATURED_CACHE_KEY);
    if (!raw || raw.length > 256 * 1024) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Keep the legacy rail available until a successful refresh replaces it.
    // Migrating here could overwrite a fresh response that arrived during the read.
    return parsed.slice(0, 40);
  } catch {
    return [];
  }
}

async function fetchWithTimeout(url: string, ms: number, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (init?.signal?.aborted) controller.abort();
  else init?.signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    init?.signal?.removeEventListener('abort', abort);
  }
}

/** The ranking half of an opportunity — everything a fit verdict needs. */
export interface OpportunityRanking {
  match: number;
  matchFit?: number;
  matchReasons: string[];
  matchRisks: string[];
  matchReasonDetails?: MatchReason[];
}

/**
 * Score ONE opportunity against the signed-in user.
 *
 * `GET /opportunities/:id` is `@Public()`: it answers with the catalog row and
 * nothing else, so `match` arrives as 0 and every fit surface on the detail
 * screen renders its unranked variant — permanently, and regardless of how
 * complete the profile is. The feed never showed this because it reads the
 * authenticated recommendations endpoint instead.
 *
 * `POST /opportunities/match-scores` exists precisely for this ("client badge
 * hydration… browse page, detail deep links") and runs the same ranking
 * pipeline as the feed, so a detail score is on the same scale as its card.
 *
 * Returns null — never a zero — when there is no verdict to show: no token
 * (a guest must not be scored anonymously), a failed/undeployed endpoint, or a
 * score of 0. Callers keep whatever they already had.
 */
export async function fetchOpportunityRanking(
  id: string,
  getAuthToken: () => Promise<string | null | undefined>,
): Promise<OpportunityRanking | null> {
  if (!id || !API_BASE_URL || !getAuthToken) return null;

  try {
    const token = await resolveAuthToken(getAuthToken);
    if (!token) return null;

    const response = await fetchWithTimeout(`${API_BASE_URL}/opportunities/match-scores`, 10000, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ opportunityIds: [id] }),
    });
    if (!response.ok) return null;

    const payload = await response.json();
    const row = (Array.isArray(payload?.scores) ? payload.scores : []).find(
      (score: any) => String(score?.id) === String(id),
    );
    if (!row) return null;

    const match = Number(row.match_score ?? row.matchScore ?? row.match ?? 0);
    // A zero is the engine saying "no verdict", not a weak one — surfacing it
    // would render as the "stretch" tier and overstate what we know.
    if (!Number.isFinite(match) || match <= 0) return null;

    const rawDetails = row.match_reason_details ?? row.matchReasonDetails;
    const rawReasons = row.match_reasons ?? row.matchReasons ?? [];
    const details = toReasonDetails(Array.isArray(rawDetails) ? rawDetails : rawReasons);

    return {
      match,
      matchFit: toOptionalScore(row.match_fit ?? row.matchFit),
      matchReasons: toReasonLabels(rawReasons),
      matchRisks: toReasonLabels(row.match_risks ?? row.matchRisks ?? []),
      matchReasonDetails: details.length > 0 ? details : undefined,
    };
  } catch {
    // Ranking is additive: a failure leaves the honest unranked read in place.
    return null;
  }
}

export type OpportunityFetchStatus = 'ok' | 'not_found' | 'error';

export interface OpportunityFetchResult {
  opportunity: Opportunity | null;
  /**
   * 'ok'        → record returned (fresh, or cached fallback when offline)
   * 'not_found' → a source that answered successfully said the record is missing
   * 'error'     → every network source failed (offline/timeout) and no cache
   */
  status: OpportunityFetchStatus;
}

export async function getOpportunity(id: string, supabase?: SupabaseClient): Promise<Opportunity | null> {
  const { opportunity } = await getOpportunityWithStatus(id, supabase);
  return opportunity;
}

export async function getOpportunityWithStatus(id: string, supabase?: SupabaseClient): Promise<OpportunityFetchResult> {
  if (!id) return { opportunity: null, status: 'not_found' };

  // Tracks whether a source that successfully answered told us the record is
  // definitively missing (vs. the request itself failing).
  let definitiveMiss = false;

  // Prefer the public backend endpoint. It's the same source the list/detail
  // recommendations come from, so ids always resolve, and it returns the full
  // record (description, benefits, requirements, aiSummary) rather than the
  // possibly-narrower row the mobile Supabase anon client can read. The direct
  // Supabase read stays as an offline fallback only.
  if (API_BASE_URL) {
    try {
      const response = await fetchWithTimeout(
        `${API_BASE_URL}/opportunities/${encodeURIComponent(id)}`,
        12000,
      );
      if (response.ok) {
        const row = await response.json();
        if (row && row.id) {
          const opportunity = normaliseOpportunity(row);
          void persistOpportunityDetail(opportunity);
          return { opportunity, status: 'ok' };
        }
        // 2xx but no record in the payload → the id doesn't exist.
        definitiveMiss = true;
      } else if (response.status === 404 || response.status === 410) {
        definitiveMiss = true;
      }
    } catch (error) {
      if (__DEV__) {
        console.warn('Backend opportunity fetch failed, falling back to Supabase:', error);
      }
    }
  }

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('opportunities')
        .select('*')
        .eq('id', id)
        .single();

      if (data && !error) {
        const opportunity = normaliseOpportunity(data);
        void persistOpportunityDetail(opportunity);
        return { opportunity, status: 'ok' };
      }
      // PGRST116 = query succeeded but returned zero rows → definitive miss.
      if ((error as { code?: string } | null)?.code === 'PGRST116') {
        definitiveMiss = true;
      }
      console.error('Error fetching single opportunity:', error || new Error('No data found'));
    } catch (error) {
      console.error('Error fetching single opportunity:', error);
    }
  }

  // A source that answered successfully said the record no longer exists.
  // That wins over any cached copy — evict it so deleted opportunities can't
  // be resurrected from the per-id detail cache forever.
  if (definitiveMiss) {
    void removeCachedOpportunity(id);
    return { opportunity: null, status: 'not_found' };
  }

  // Both network sources failed (offline / cold-start / timeout). Fall back to
  // the last-known full record so the detail screen shows content instead of
  // the "not found" scaffold. Callers still revalidate on the next open.
  const cached = await getCachedOpportunity(id);
  if (cached) return { opportunity: cached, status: 'ok' };
  return { opportunity: null, status: 'error' };
}

export function clearOpportunitiesCache() {
  memorySnapshots.clear();
  feedRequests = new WeakMap();
}
