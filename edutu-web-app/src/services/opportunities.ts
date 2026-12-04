import type {
  Opportunity,
  OpportunityDifficulty,
  OpportunitySource,
  OpportunityTrust,
  DeadlineConfidence,
} from "../types/opportunity";
import {
  differenceInCalendarDays,
  endOfDay,
  isBefore,
  isValid,
  parseISO,
} from "date-fns";
import { getApiBaseUrl } from "../lib/apiBaseUrl";
import { normalizeExternalUrl } from "../lib/externalUrl";
import { syncOpportunityInventorySnapshot } from "./analyticsAggregator";
import { updateOpportunitiesInN8n } from "./n8nIntegration";
import { productApiRequest, isProductApiUnavailableError } from "./productApi";
import { paidToolPath } from "../features/workspace/paidRoutes";
import { toMatchReasons } from "./serverMatchStore";
import type { MatchReason } from "./personalizedRecommendations";
import { deduplicateOpportunities } from "./opportunityDeduplication";

let cachedOpportunities: Opportunity[] | null = null;
let cachedOpportunitiesAt = 0;
let publicFeedPreview: Opportunity[] | null = null;
let pendingPublicFeed: Promise<Opportunity[]> | null = null;
let revalidatePromise: Promise<void> | null = null;

// v4 drops cached descriptions that predate the stricter public deadline
// sanitizer. Otherwise an updated app can keep showing stale deadline copy
// from localStorage even after the API has corrected the public projection.
const SNAPSHOT_STORAGE_KEY = "edutu:opportunities:snapshot:v4";
const DASHBOARD_CATALOG_KEY = "edutu:dashboard:public-catalog:v1";
const SNAPSHOT_FRESH_MS = 10 * 60 * 1000;

type OpportunitiesListener = (opportunities: Opportunity[], preview: boolean) => void;
const opportunityListeners = new Set<OpportunitiesListener>();

/**
 * Subscribe to cache updates so hooks can reflect background revalidations
 * (stale-while-revalidate) without refetching themselves.
 */
export function subscribeToOpportunities(
  listener: OpportunitiesListener,
): () => void {
  opportunityListeners.add(listener);
  if (publicFeedPreview && !cachedOpportunities) listener(publicFeedPreview, true);
  return () => {
    opportunityListeners.delete(listener);
  };
}

function notifyOpportunityListeners(rows: Opportunity[], preview = false) {
  opportunityListeners.forEach((listener) => {
    try {
      listener(rows, preview);
    } catch {
      // A broken listener must not take down the cache pipeline.
    }
  });
}

function persistSnapshot(rows: Opportunity[], savedAt = Date.now(), key = SNAPSHOT_STORAGE_KEY) {
  try {
    window.localStorage.setItem(
      key,
      JSON.stringify({ savedAt, rows }),
    );
  } catch {
    // Storage may be full or unavailable (private mode) — cache is optional.
  }
}

function readSnapshot(key = SNAPSHOT_STORAGE_KEY): { savedAt: number; rows: Opportunity[] } | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed.savedAt !== "number" ||
      !Array.isArray(parsed.rows)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function setOpportunityCache(rows: Opportunity[], persistedAt = Date.now()) {
  cachedOpportunities = rows;
  cachedOpportunitiesAt = persistedAt;
  persistSnapshot(rows);
  notifyOpportunityListeners(rows);
}

/**
 * Synchronously return the best known opportunity list (memory first, then the
 * localStorage snapshot). Lets screens paint instantly while fresh data loads.
 */
export function getCachedOpportunitiesSync(): Opportunity[] | null {
  if (cachedOpportunities) {
    return cachedOpportunities;
  }

  const snapshot = readSnapshot();
  if (snapshot?.rows.length && Date.now() - snapshot.savedAt <= SNAPSHOT_FRESH_MS) {
    // A snapshot may have been saved by an older app build before duplicate
    // imports were collapsed. Clean it before the first paint so a fresh local
    // cache never brings duplicate opportunities back after an app update.
    cachedOpportunities = deduplicateOpportunities(snapshot.rows);
    cachedOpportunitiesAt = snapshot.savedAt;
    return cachedOpportunities;
  }

  return null;
}

const SOURCE_BRAND_RE =
  /\b(?:dixcoverhubx|dixcover\s*hubx|opportunities\s*circle|oya\s*opportunities|scholars4dev|global\s*scholar\s*desk|scholarship\s*portal|jobs\.smartyacad\.com)\b/i;
const SOURCE_PAGE_CHROME_RE =
  /save\s*(?:&|and)\s*track\s*(?:the\s+)?deadline|join\s+(?:our\s+)?whatsapp(?:\s+channel)?|expected\s+to\s+reopen|all\s+subjects|international\s+students/gi;
const SCRAPER_ARTIFACT_RE =
  /\b(?:by\s+admin|posted\s+by|written\s+by|read\s+more|continue\s+reading|leave\s+a\s+comment|comments?|share\s+this|related\s+posts?)\b/i;
const PUBLIC_TAG_BLOCKLIST = new Set([
  "scraped",
  "scraper",
  "imported",
  "automation",
  "source",
]);

export const fallbackOpportunities: Opportunity[] = [];

export function getFallbackOpportunities(): Opportunity[] {
  return fallbackOpportunities;
}

export function parseOpportunityDeadline(
  deadline?: string | null,
): Date | null {
  if (!deadline) {
    return null;
  }

  const isoParsed = parseISO(deadline);
  if (isValid(isoParsed)) {
    return isoParsed;
  }

  const fallbackParsed = new Date(deadline);
  return isValid(fallbackParsed) ? fallbackParsed : null;
}

export function getOpportunityDaysLeft(
  deadline?: string | null,
  now: Date = new Date(),
): number | null {
  const parsed = parseOpportunityDeadline(deadline);
  if (!parsed) {
    return null;
  }

  const daysLeft = differenceInCalendarDays(parsed, now);
  return daysLeft >= 0 ? daysLeft : null;
}

export function isOpportunityExpired(
  opportunity: Pick<Opportunity, "deadline" | "status">,
  now: Date = new Date(),
): boolean {
  if (opportunity.status?.toLowerCase() === "closed") return true;
  const { deadline } = opportunity;
  if (!deadline) {
    return false;
  }

  const parsed = parseISO(deadline);
  if (!isValid(parsed)) {
    return false;
  }

  return isBefore(endOfDay(parsed), now);
}

interface FetchOptions {
  signal?: AbortSignal;
  force?: boolean;
  userId?: string;
  limit?: number;
  offset?: number;
  status?: string;
  category?: string;
}

export interface FetchOpportunityRecommendationsOptions {
  limit?: number;
  minMatchScore?: number;
  excludeOpportunityIds?: string[];
  message?: string;
}

export type RecommendationEligibilityStatus =
  | "matched"
  | "unknown"
  | "ineligible";

export interface PersonalizedOpportunity {
  opportunity: Opportunity;
  matchScore: number;
  matchReasons: string[];
  /** Structured reasons from the server engine (kind/label/points). */
  matchReasonDetails?: MatchReason[];
  matchRisks: string[];
  aiSummary: string | null;
  aiTags: string[];
  /** The server's hard eligibility result for this recommendation. */
  eligibilityStatus: RecommendationEligibilityStatus;
  /** Versioned policy that produced the eligibility result. */
  eligibilityPolicy: string | null;
}

type BackendOpportunityRow = Record<string, unknown>;

// The backend row is untrusted JSON, so these narrow a field to the type the
// Opportunity contract promises instead of trusting whatever arrived. JSON
// only carries strings/numbers/booleans/null, so a value of the wrong type
// here means the field was absent or malformed — treat it as missing.
function pickOptionalString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

function pickNullableString(...values: unknown[]): string | null {
  return pickOptionalString(...values) ?? null;
}

function normalizeDeadlineConfidence(
  value: unknown,
): DeadlineConfidence | null {
  return value === "explicit" ||
    value === "inferred" ||
    value === "rolling" ||
    value === "unknown"
    ? value
    : null;
}

/**
 * Narrow the backend's `trust` block. Absent on legacy/admin payloads, so the
 * UI treats a missing block as "no signal" rather than fabricating one.
 */
function pickOpportunityTrust(value: unknown): OpportunityTrust | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  return {
    verificationStatus:
      typeof raw.verificationStatus === "string"
        ? raw.verificationStatus
        : "unverified",
    lastVerifiedAt:
      typeof raw.lastVerifiedAt === "string" ? raw.lastVerifiedAt : null,
    deadlineConfidence: normalizeDeadlineConfidence(raw.deadlineConfidence),
    deadlineNeedsReview: raw.deadlineNeedsReview === true,
    verificationMethod:
      typeof raw.verificationMethod === "string"
        ? raw.verificationMethod
        : null,
    sourceDomain:
      typeof raw.sourceDomain === "string" ? raw.sourceDomain : null,
  };
}

function pickOptionalBoolean(...values: unknown[]): boolean | undefined {
  for (const value of values) {
    if (typeof value === "boolean") return value;
  }
  return undefined;
}

function pickOptionalNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}

// Application fee is persisted as `metadata.application_fee` (snake_case). We
// only ever surface what the data explicitly says: `is_free` when it is a real
// boolean, `amount` when it is a real number. Anything else stays null so the UI
// renders nothing rather than guessing that an opportunity is free (or not).
function pickApplicationFee(value: unknown): Opportunity["applicationFee"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const fee = value as Record<string, unknown>;
  const isFree = typeof fee.is_free === "boolean" ? fee.is_free : null;
  const amount =
    typeof fee.amount === "number" && Number.isFinite(fee.amount)
      ? fee.amount
      : null;
  const currency =
    typeof fee.currency === "string" && fee.currency.trim()
      ? fee.currency.trim()
      : null;
  if (isFree === null && amount === null) {
    return null;
  }
  return { isFree, amount, currency };
}

function pickRecord(...values: unknown[]): Record<string, unknown> | undefined {
  for (const value of values) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  }
  return undefined;
}

function isOpportunitySource(value: unknown): value is OpportunitySource {
  return (
    value === "admin" ||
    value === "n8n" ||
    value === "manual" ||
    value === "import"
  );
}

function normaliseStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Reason lists may arrive as plain strings or {kind,label,points} objects —
 * always reduce to display labels so nothing renders "[object Object]".
 */
function coerceReasonLabels(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => {
      if (typeof item === "string") return item.trim();
      if (item && typeof item === "object") {
        const label = (item as { label?: unknown }).label;
        if (typeof label === "string") return label.trim();
      }
      return "";
    })
    .filter(Boolean);
}

function pickStringValue(fallback: string, ...values: unknown[]): string {
  for (const value of values) {
    if (typeof value !== "string") {
      continue;
    }

    const trimmed = value.replace(/\s+/g, " ").trim();
    if (trimmed) {
      return trimmed;
    }
  }

  return fallback;
}

function pickOpportunityUrl(...values: unknown[]): string | undefined {
  for (const value of values) {
    const url = normalizeExternalUrl(value);
    if (url) {
      return url;
    }
  }

  return undefined;
}

function cleanOpportunityText(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  return value
    .replace(/\s+/g, " ")
    .replace(/\bBy\s+Admin\s+On\s+[A-Z][a-z]+\s+\d{1,2},\s+20\d{2}\b/g, " ")
    .replace(/\bBy\s+Admin\b/gi, " ")
    .replace(/\b(?:posted|written)\s+by\s+[^.]{1,60}/gi, " ")
    .replace(SOURCE_BRAND_RE, "the official organizer")
    .replace(SCRAPER_ARTIFACT_RE, " ")
    .replace(/\s*(?:\[\s*(?:\.{3}|…)\s*\]|\(\s*(?:\.{3}|…)\s*\))/gu, "")
    .replace(/\s*(?:\.{3}|…)\s*$/u, "")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Keep the source's long-form structure for detail pages. Short labels can
 * safely collapse whitespace, but descriptions often use blank lines, bullets,
 * and deliberate line breaks to separate application instructions.
 */
function cleanOpportunityLongFormText(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  const wasTruncated = /(?:\.{3}|…)\s*$/u.test(value.trim());
  const cleaned = value
    .replace(/\r\n?/g, "\n")
    .replace(/<br\s*\/?>(?=\s*)/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6])>/gi, "\n\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/\bBy\s+Admin\s+On\s+[A-Z][a-z]+\s+\d{1,2},\s+20\d{2}\b/g, " ")
    .replace(/\bBy\s+Admin\b/gi, " ")
    .replace(/\b(?:posted|written)\s+by\s+[^.]{1,60}/gi, " ")
    .replace(SOURCE_BRAND_RE, "the official organizer")
    .replace(SCRAPER_ARTIFACT_RE, " ")
    .replace(/\s*(?:\[\s*(?:\.{3}|…)\s*\]|\(\s*(?:\.{3}|…)\s*\))/gu, "")
    .replace(/\s*(?:\.{3}|…)\s*$/u, "")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return wasTruncated && cleaned ? `${cleaned}…` : cleaned;
}

function isSourceArtifact(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return SOURCE_BRAND_RE.test(value) || SCRAPER_ARTIFACT_RE.test(value);
}

function isSourcePageChromeDump(value: unknown): boolean {
  if (typeof value !== "string") return false;
  // A single phrase can occur in legitimate copy. Several independent page
  // controls/content-index labels in one short summary indicate that the
  // scraper captured a page shell instead of the opportunity description.
  return new Set(value.match(SOURCE_PAGE_CHROME_RE) ?? []).size >= 2;
}

function pickPublicStringValue(fallback: string, ...values: unknown[]): string {
  for (const value of values) {
    const cleaned = cleanOpportunityText(value);
    if (cleaned && !isSourceArtifact(value)) {
      return cleaned;
    }
  }

  return fallback;
}

function cleanPublicTags(...values: unknown[]): string[] {
  return Array.from(
    new Set(
      values
        .flatMap((value) => normaliseStringArray(value))
        .filter((tag) => !isSourceArtifact(tag))
        .map(cleanOpportunityText)
        .filter((tag) => tag && !PUBLIC_TAG_BLOCKLIST.has(tag.toLowerCase())),
    ),
  ).slice(0, 8);
}

function cleanPublicStringArray(...values: unknown[]): string[] {
  for (const value of values) {
    const normalised = normaliseStringArray(value)
      .filter((item) => !isSourceArtifact(item))
      .map(cleanOpportunityText)
      .filter(Boolean);
    if (normalised.length > 0) {
      return Array.from(new Set(normalised));
    }
  }

  return [];
}

function pickLongestStringValue(
  fallback: string,
  ...values: unknown[]
): string {
  const candidates = values
    .filter((value) => !isSourcePageChromeDump(value))
    .map(cleanOpportunityLongFormText)
    .filter(Boolean)
    .sort((left, right) => right.length - left.length);

  return candidates[0] || fallback;
}

function formatCategoryLabel(value: string): string {
  return value
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map(
      (part) => `${part.charAt(0).toUpperCase()}${part.slice(1).toLowerCase()}`,
    )
    .join(" ");
}

function pickCategory(
  row: BackendOpportunityRow,
  metadata: Record<string, unknown>,
): string {
  // Prefer the backend's canonical classification because legacy source
  // display labels can be stale. Generic canonical values fall back to a
  // useful legacy label, or omit the chip rather than showing "General".
  const canonicalCategory = pickStringValue(
    "",
    row.canonical_category,
    row.canonicalCategory,
    metadata.canonical_category,
  );

  if (canonicalCategory && !/^(general|other)$/i.test(canonicalCategory)) {
    return formatCategoryLabel(canonicalCategory);
  }

  const fallbackCategory = pickStringValue("", row.category);
  return /^(general|other)$/i.test(fallbackCategory)
    ? ""
    : formatCategoryLabel(fallbackCategory);
}

function normaliseDifficulty(value: unknown): OpportunityDifficulty {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (raw === "easy" || raw === "beginner") {
    return "Easy";
  }
  if (raw === "hard" || raw === "advanced") {
    return "Hard";
  }
  return "Medium";
}

function extractOpportunityRows(payload: unknown): BackendOpportunityRow[] {
  if (Array.isArray(payload)) {
    return payload as BackendOpportunityRow[];
  }

  if (!payload || typeof payload !== "object") {
    return [];
  }

  const source = payload as Record<string, unknown>;
  const data =
    source.data ??
    source.opportunities ??
    source.recommendations ??
    source.rows ??
    source.items ??
    source.results;

  if (Array.isArray(data)) {
    return data as BackendOpportunityRow[];
  }

  return [];
}

function extractRecommendationEnvelope(payload: unknown): {
  rows: BackendOpportunityRow[];
  eligibilityPolicy: string | null;
} {
  const source =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : null;
  const policy = source?.eligibility_policy ?? source?.eligibilityPolicy;

  return {
    rows: extractOpportunityRows(payload),
    eligibilityPolicy: typeof policy === "string" ? policy : null,
  };
}

function normalizeRecommendationEligibilityStatus(
  value: unknown,
): RecommendationEligibilityStatus {
  if (value === "matched" || value === "ineligible") return value;
  return "unknown";
}

function normaliseOpportunity(row: BackendOpportunityRow): Opportunity {
  const metadata = (
    row.metadata && typeof row.metadata === "object" ? row.metadata : {}
  ) as Record<string, unknown>;
  const rawDifficulty =
    row.difficulty ??
    metadata.difficulty ??
    metadata.difficulty_level ??
    metadata.level;
  const rawMatch =
    row.match ??
    metadata.match_score ??
    metadata.matchScore ??
    row.quality_score ??
    row.qualityScore ??
    0;
  const title = pickStringValue("Untitled opportunity", row.title, row.name);
  // Never fabricate data: when a field is missing we return an empty string
  // and let the UI omit it, rather than rendering generic filler text.
  //
  // NOTE: an org that merely repeats the title is NOT stripped here. It stays
  // on the model because JSON-LD needs it (`hiringOrganization` / `provider`
  // fall back to "Edutu", which would be a false claim). Whether it is worth
  // *showing* beside a title is a view decision — see lib/organizationLabel.
  const organization = pickPublicStringValue(
    "",
    metadata.public_organization,
    row.organization,
    row.provider,
  );
  const category = pickCategory(row, metadata);
  const summary = pickStringValue(
    "",
    ...[row.refined_summary, row.summary, metadata.summary].filter(
      (value) => !isSourcePageChromeDump(value),
    ),
  );
  const description = pickLongestStringValue(
    "",
    metadata.full_description,
    metadata.fullDescription,
    metadata.long_description,
    metadata.longDescription,
    metadata.description,
    "",
    row.description,
    row.refined_summary,
    row.summary,
    metadata.summary,
  );
  const primaryImage = pickNullableString(
    row.image,
    row.image_url,
    row.cover_image,
    row.imageUrl,
    metadata.image,
    metadata.image_url,
    metadata.source_image_url,
    row.source_image_url,
  );
  const shareCard = pickRecord(metadata.share_card, metadata.shareCard);
  const stableImage = pickNullableString(
    row.share_image_url,
    row.shareImageUrl,
    shareCard?.url,
  );
  const createdAt = pickOptionalString(row.created_at, row.createdAt);
  const lastUpdated =
    pickOptionalString(row.updated_at, row.updatedAt, row.updated) ?? createdAt;

  return {
    // Detail routes resolve canonical database IDs. A generated or external
    // ID can make a card look usable while guaranteeing that its detail URL
    // returns not-found after a refresh, so keep missing IDs empty and filter
    // those rows out at feed boundaries below.
    id: String(row.id ?? row.opportunity_id ?? ""),
    title,
    organization,
    category,
    deadline: pickNullableString(
      row.close_date,
      row.deadline,
      row.application_deadline,
    ),
    location: pickStringValue("", row.location, row.target_region),
    summary,
    description,
    requirements: cleanPublicStringArray(
      row.requirements,
      metadata.requirements,
      metadata.eligibility,
    ),
    benefits: cleanPublicStringArray(row.benefits, metadata.benefits),
    applicationProcess: cleanPublicStringArray(
      row.application_process,
      metadata.application_process,
      metadata.applicationProcess,
    ),
    image: primaryImage ?? stableImage,
    imageFallback: primaryImage ? stableImage : null,
    match: Number.isFinite(Number(rawMatch)) ? Number(rawMatch) : 0,
    difficulty: normaliseDifficulty(rawDifficulty),
    applicants: pickOptionalString(row.applicants, metadata.applicants),
    successRate: pickOptionalString(row.success_rate, metadata.success_rate),
    status: pickOptionalString(row.status),
    verifiedProviderUrl: pickOpportunityUrl(row.verified_provider_url, row.verifiedProviderUrl),
    applyUrl: pickOpportunityUrl(
      row.application_url,
      row.applicationUrl,
      row.applyUrl,
      row.apply_url,
      row.link,
      row.canonical_url,
      row.canonicalUrl,
      row.url,
      metadata.application_url,
      metadata.applicationUrl,
      metadata.applyUrl,
      metadata.apply_url,
      metadata.link,
      metadata.canonical_url,
      metadata.canonicalUrl,
      metadata.url,
    ),
    sourceUrl: pickOpportunityUrl(
      row.source_url,
      row.sourceUrl,
      row.canonical_url,
      row.canonicalUrl,
      metadata.source_url,
      metadata.sourceUrl,
      metadata.canonical_url,
      metadata.canonicalUrl,
    ),
    lastUpdated,
    source: isOpportunitySource(row.source) ? row.source : undefined,
    externalId: pickOptionalString(row.external_id),
    tags: cleanPublicTags(
      row.tags,
      metadata.public_tags,
      metadata.tags,
      metadata.aiTags,
    ),
    isRemote: pickOptionalBoolean(row.is_remote, row.isRemote),
    featured: pickOptionalBoolean(row.is_featured, row.featured),
    stipend: pickOptionalNumber(row.stipend),
    currency: pickOptionalString(row.currency),
    applicationFee: pickApplicationFee(
      metadata.application_fee ?? metadata.applicationFee,
    ),
    eligibility: pickRecord(row.eligibility, metadata.eligibility),
    openDate: pickNullableString(row.open_date, row.openDate),
    createdAt,
    createdBy: pickOptionalString(row.created_by, row.createdBy),
    viewCount: pickOptionalNumber(row.view_count, row.viewCount),
    applyCount: pickOptionalNumber(row.apply_count, row.applyCount),
    bookmarkCount: pickOptionalNumber(row.bookmark_count, row.bookmarkCount),
    trust: pickOpportunityTrust(row.trust),
  };
}

function normaliseOpportunityRows(
  rows: BackendOpportunityRow[],
): Opportunity[] {
  return rows
    .filter(hasCanonicalOpportunityId)
    .map(normaliseOpportunity)
    .filter((opportunity) => Boolean(opportunity.id));
}

function hasCanonicalOpportunityId(row: BackendOpportunityRow): boolean {
  return Boolean(String(row.id ?? row.opportunity_id ?? "").trim());
}

function buildBackendUrl(path: string, params?: URLSearchParams): string {
  const apiBaseUrl = getApiBaseUrl("Opportunities API");
  const query = params && params.toString() ? `?${params.toString()}` : "";
  return `${apiBaseUrl}${path}${query}`;
}

async function requestStaticOpportunitySnapshot(
  options: FetchOptions = {},
): Promise<Opportunity[]> {
  const response = await fetch("/data/opportunities.json", {
    method: "GET",
    signal: options.signal,
    headers: {
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    throw new Error(
      `Opportunity snapshot request failed with ${response.status}`,
    );
  }

  const payload = await response.json().catch(() => null);
  const rows = extractOpportunityRows(payload);

  return deduplicateOpportunities(normaliseOpportunityRows(rows));
}

async function assertOpportunityServiceReady(signal?: AbortSignal): Promise<void> {
  const response = await fetch(buildBackendUrl("/health/ready"), {
    method: "GET",
    credentials: "omit",
    signal,
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error("Opportunities are temporarily unavailable. Please try again.");
  }
}

// The backend public feed caps each page (PUBLIC_FEED_PAGE_SIZE = 60) and caps
// offset depth (PUBLIC_FEED_MAX_OFFSET = 480) as an anti-harvest measure. A
// single request therefore never returns more than 60 rows, so to browse the
// full active catalog we pull the pages until a short/empty page or the cap.
// Must match the backend's page size — a page shorter than this marks the end
// of the catalog and stops the pagination walk.
const PUBLIC_FEED_PAGE_SIZE = 60;
const PUBLIC_FEED_MAX_OFFSET = 2040;
// How many pages to request per parallel batch during the catalog walk. Keeps
// cold loads fast without firing 30+ concurrent requests when the catalog is
// small — each batch stops the walk as soon as it sees a short/empty page.
const PUBLIC_FEED_WALK_BATCH = 8;

async function requestOpportunityPage(
  options: FetchOptions = {},
): Promise<Opportunity[]> {
  const params = new URLSearchParams();
  params.set(
    "limit",
    String(Math.min(Math.max(Number(options.limit) || 100, 1), 100)),
  );

  if (
    typeof options.offset === "number" &&
    Number.isFinite(options.offset) &&
    options.offset > 0
  ) {
    params.set("offset", String(Math.floor(options.offset)));
  }

  params.set("status", options.status || "active");

  if (options.category) {
    params.set("category", options.category);
  }

  const response = await fetch(buildBackendUrl("/opportunities", params), {
    method: "GET",
    credentials: "omit",
    signal: options.signal,
    headers: {
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    const message = `Opportunity API request failed with ${response.status}`;
    throw new Error(message);
  }

  const payload = await response.json().catch(() => null);
  const rows = extractOpportunityRows(payload);

  return normaliseOpportunityRows(rows);
}

export async function fetchPublicArchive(page: number, category: string, query: string) {
  const params = new URLSearchParams({ page: String(page) });
  if (category) params.set("category", category);
  if (query) params.set("q", query);
  const response = await fetch(buildBackendUrl("/opportunities/catalog/archive", params), {
    credentials: "omit", signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("Opportunity catalogue unavailable");
  const result = await response.json();
  if (!Array.isArray(result.items) || !Number.isSafeInteger(result.total) || result.total < 0) {
    throw new Error("Invalid opportunity catalogue page");
  }
  return { data: normaliseOpportunityRows(result.items), total: Number(result.total) };
}

async function requestOpportunityList(
  options: FetchOptions = {},
  onFirstPage?: (rows: Opportunity[]) => void,
): Promise<Opportunity[]> {
  // Callers that ask for an explicit single page (limit/offset) get exactly
  // that page. The default browse feed pulls every page so the UI shows the
  // whole active catalog instead of just the first capped page.
  if (
    (typeof options.limit === "number" && options.limit > 0) ||
    (typeof options.offset === "number" && options.offset > 0)
  ) {
    return deduplicateOpportunities(await requestOpportunityPage(options));
  }

  const aggregated: Opportunity[] = [];
  const seen = new Set<string>();

  const pushPage = (page: Opportunity[]) => {
    for (const opportunity of page) {
      const key = String(opportunity.id ?? "");
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      aggregated.push(opportunity);
    }
  };

  // Fetch the first page up front: it both establishes the catalog exists and
  // tells us whether there's more to pull. Failing here fails the whole feed.
  const firstPage = await requestOpportunityPage({ ...options, offset: 0 });
  pushPage(firstPage);

  // A short first page means the catalog fits in one request — no walk needed.
  if (firstPage.length >= PUBLIC_FEED_PAGE_SIZE) {
    onFirstPage?.(firstPage);
    // Pull the rest in parallel batches: each batch collapses several
    // round-trips (the cold-start win) while a short/empty page inside a
    // batch ends the walk, so a small catalog never fans out to 30+ requests.
    let offset = PUBLIC_FEED_PAGE_SIZE;
    walk: while (offset <= PUBLIC_FEED_MAX_OFFSET) {
      const offsets: number[] = [];
      for (
        let i = 0;
        i < PUBLIC_FEED_WALK_BATCH && offset <= PUBLIC_FEED_MAX_OFFSET;
        i++, offset += PUBLIC_FEED_PAGE_SIZE
      ) {
        offsets.push(offset);
      }

      const results = await Promise.allSettled(
        offsets.map((pageOffset) =>
          requestOpportunityPage({ ...options, offset: pageOffset }),
        ),
      );

      // Aggregate in offset order and stop at the first short/empty page —
      // that marks the end of the catalog; anything past it is padding.
      for (const result of results) {
        if (result.status === "rejected") {
          // Keep the rows we already have rather than failing the whole feed.
          console.warn("Opportunity page fetch failed:", result.reason);
          break walk;
        }
        pushPage(result.value);
        if (result.value.length < PUBLIC_FEED_PAGE_SIZE) break walk;
      }
    }
  }

  return deduplicateOpportunities(aggregated);
}

function revalidateOpportunitiesInBackground(options: FetchOptions) {
  if (revalidatePromise) {
    return;
  }

  revalidatePromise = (async () => {
    try {
      const { signal: _signal, ...rest } = options;
      const rows = await requestOpportunityList(rest);
      if (rows.length > 0) {
        setOpportunityCache(rows);
      }
    } catch (error) {
      console.warn("Background opportunity refresh failed:", error);
    } finally {
      revalidatePromise = null;
    }
  })();
}

export async function fetchOpportunities(
  options: FetchOptions = {},
): Promise<Opportunity[]> {
  const { force } = options;

  if (!force) {
    const cached = getCachedOpportunitiesSync();
    if (cached) {
      // Stale-while-revalidate: serve instantly, refresh quietly when stale.
      if (Date.now() - cachedOpportunitiesAt > SNAPSHOT_FRESH_MS) {
        revalidateOpportunitiesInBackground(options);
      }
      return cached;
    }
  }

  // A public catalog walk may span multiple pages. Share that work across
  // mounted screens, but keep filters, abort signals and user side effects isolated.
  if (options.signal || options.userId || options.limit !== undefined ||
      options.offset !== undefined || options.status || options.category) {
    return loadOpportunityFeed(options);
  }
  if (!pendingPublicFeed) {
    const pending = loadOpportunityFeed(options, (firstPage) => {
      if (pendingPublicFeed !== pending || cachedOpportunities) return;
      publicFeedPreview = deduplicateOpportunities(firstPage);
      notifyOpportunityListeners(publicFeedPreview, true);
    }).finally(() => {
      if (pendingPublicFeed === pending) {
        pendingPublicFeed = null;
        publicFeedPreview = null;
      }
    });
    pendingPublicFeed = pending;
  }
  return pendingPublicFeed;
}

async function loadOpportunityFeed(options: FetchOptions, onFirstPage?: (rows: Opportunity[]) => void): Promise<Opportunity[]> {
  try {
    const normalised = await requestOpportunityList(options, onFirstPage);
    const resolvedOpportunities =
      normalised.length > 0
        ? normalised
        : await requestStaticOpportunitySnapshot(options);

    // A backend outage can currently fall back to an empty static snapshot
    // and look identical to a genuinely empty catalog. Probe readiness only
    // in that ambiguous case so the UI can show a recoverable error instead
    // of telling learners that no opportunities exist.
    if (resolvedOpportunities.length === 0) {
      await assertOpportunityServiceReady(options.signal);
    }

    if (resolvedOpportunities.length > 0) {
      setOpportunityCache(resolvedOpportunities);
    }

    // An empty response is not proof that the catalog is empty. A transient
    // database/API read must never erase a known-good feed or turn it into a
    // sticky in-memory empty cache. Keep the last usable catalog and let the
    // next refresh try the source again.
    if (resolvedOpportunities.length === 0) {
      const staleCache = getCachedOpportunitiesSync();
      if (staleCache && staleCache.length > 0) {
        console.warn(
          "Empty opportunity response; keeping the last known catalog",
        );
        return staleCache;
      }
    }

    if (resolvedOpportunities.length > 0) {
      void (async () => {
        try {
          await syncOpportunityInventorySnapshot(resolvedOpportunities);
          if (options.userId) {
            await updateOpportunitiesInN8n(
              resolvedOpportunities,
              options.userId,
            );
          }
        } catch (err) {
          console.error(
            "Failed to sync opportunity analytics or update n8n:",
            err,
          );
        }
      })();
    }

    return resolvedOpportunities;
  } catch (error) {
    console.error("Error fetching opportunities from backend:", error);

    try {
      const snapshotOpportunities =
        await requestStaticOpportunitySnapshot(options);
      if (snapshotOpportunities.length > 0) {
        setOpportunityCache(snapshotOpportunities);
        return snapshotOpportunities;
      }
    } catch (snapshotError) {
      console.error(
        "Error loading static opportunity snapshot:",
        snapshotError,
      );
    }

    // Last resort: any stale local snapshot beats a blank feed.
    const staleCache = cachedOpportunities ?? readSnapshot()?.rows ?? null;
    if (staleCache) {
      return staleCache;
    }

    throw error;
  }
}

/** Fetch closed opportunities through the same free, bounded public feed. */
export async function fetchClosedOpportunities(): Promise<Opportunity[]> {
  return requestOpportunityList({ status: "closed" });
}

/** Search the complete public catalogue for bounded selector surfaces. */
export async function searchOpportunityCatalog(
  query: string,
  signal?: AbortSignal,
): Promise<Opportunity[]> {
  const term = query.trim();
  if (term.length < 2) return [];
  const params = new URLSearchParams({ q: term, limit: "60" });
  const response = await fetch(
    `${getApiBaseUrl("Opportunities API")}/opportunities/catalog?${params}`,
    { headers: { Accept: "application/json" }, signal, credentials: "omit" },
  );
  if (!response.ok) {
    throw new Error("Opportunity search could not be loaded.");
  }
  const payload = (await response.json()) as {
    items?: BackendOpportunityRow[];
  };
  return Array.isArray(payload.items)
    ? normaliseOpportunityRows(payload.items)
    : [];
}

export async function fetchOpportunityRecommendations(
  token: string,
  options: FetchOpportunityRecommendationsOptions = {},
): Promise<PersonalizedOpportunity[]> {
  const body: Record<string, unknown> = {
    limit: Math.min(Math.max(Number(options.limit) || 24, 1), 50),
    minMatchScore: Math.min(
      Math.max(Number(options.minMatchScore) || 0, 0),
      100,
    ),
  };

  if (options.message) {
    body.message = options.message;
  }

  if (options.excludeOpportunityIds?.length) {
    body.excludeOpportunityIds = options.excludeOpportunityIds;
  }

  const payload = await productApiRequest<unknown>(
    paidToolPath("/opportunities/recommendations"), token,
    { method: "POST", body: JSON.stringify(body) },
  );
  return readVerifiedRecommendations(payload);
}

/** Fetch one public page without replacing Explore's complete catalog cache. */
export async function fetchDashboardCatalog(signal: AbortSignal): Promise<Opportunity[]> {
  const rows = await requestOpportunityList({ limit: 24, status: "active", signal });
  if (!signal.aborted) persistSnapshot(rows, Date.now(), DASHBOARD_CATALOG_KEY);
  return rows;
}

export function getCachedDashboardCatalog(): Opportunity[] {
  const page = readSnapshot(DASHBOARD_CATALOG_KEY);
  if (page && Date.now() - page.savedAt <= SNAPSHOT_FRESH_MS) return page.rows;
  return getCachedOpportunitiesSync() ?? [];
}

export async function fetchDashboardPicks(token: string) {
  const payload = await productApiRequest<{ reviewed_candidates: number; opportunities: unknown[] }>(
    "/opportunities/home-picks", token, { timeoutMs: 30_000, maxAttempts: 1 },
  );
  if (!Array.isArray(payload?.opportunities)) throw new Error("Dashboard picks could not be loaded.");
  return {
    recommendations: readVerifiedRecommendations(payload),
    awaitingCatalogReview: payload.reviewed_candidates === 0,
  };
}

function readVerifiedRecommendations(payload: unknown): PersonalizedOpportunity[] {
  const envelope = extractRecommendationEnvelope(payload);

  return envelope.rows
    .filter(hasCanonicalOpportunityId)
    .map((row) => {
      const rowMetadata = pickRecord(row.metadata) ?? {};
      const rawMatch =
        row.match ??
        row.match_score ??
        row.matchScore ??
        rowMetadata.match_score ??
        rowMetadata.matchScore ??
        0;
      const matchScore = Number.isFinite(Number(rawMatch))
        ? Number(rawMatch)
        : 0;
      const opportunity = normaliseOpportunity({
        ...row,
        match: matchScore,
      });
      const eligibilityStatus = normalizeRecommendationEligibilityStatus(
        row.eligibility_status ?? row.eligibilityStatus,
      );
      const eligibilityPolicyValue =
        row.eligibility_policy ??
        row.eligibilityPolicy ??
        envelope.eligibilityPolicy;
      const eligibilityPolicy =
        typeof eligibilityPolicyValue === "string"
          ? eligibilityPolicyValue
          : null;

      return {
        opportunity,
        matchScore: opportunity.match,
        matchReasons: coerceReasonLabels(row.match_reasons ?? row.matchReasons),
        matchReasonDetails: toMatchReasons(row),
        matchRisks: normaliseStringArray(row.match_risks ?? row.matchRisks),
        aiSummary:
          typeof row.ai_summary === "string"
            ? row.ai_summary
            : typeof row.aiSummary === "string"
              ? row.aiSummary
              : null,
        aiTags: cleanPublicTags(row.ai_tags, row.aiTags),
        eligibilityStatus,
        eligibilityPolicy,
      };
    })
    // Personalized results are safe to render only when the versioned server
    // policy explicitly confirmed the profile match. Older or degraded API
    // responses must never silently become recommendations.
    .filter(
      (item) =>
        item.eligibilityStatus === "matched" &&
        item.eligibilityPolicy === "profile_checked_v1",
    );
}

export interface OpportunityMatchScore {
  id: string;
  matchScore: number;
  matchReasons: string[];
  matchReasonDetails: MatchReason[];
  matchRisks: string[];
  eligibilityStatus: RecommendationEligibilityStatus;
  eligibilityPolicy: string | null;
}

const MATCH_SCORES_CHUNK_SIZE = 50;

/**
 * Fetch server-computed match scores for arbitrary opportunity ids
 * (POST /opportunities/match-scores, Clerk-authed). Requests are chunked to
 * the API's 50-id limit and flattened. When the route is missing (older
 * deploys) this degrades silently to whatever was already collected.
 */
export async function fetchOpportunityMatchScores(
  token: string,
  ids: string[],
): Promise<OpportunityMatchScore[]> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  const results: OpportunityMatchScore[] = [];

  for (
    let index = 0;
    index < uniqueIds.length;
    index += MATCH_SCORES_CHUNK_SIZE
  ) {
    const chunk = uniqueIds.slice(index, index + MATCH_SCORES_CHUNK_SIZE);

    let payload: unknown;
    try {
      payload = await productApiRequest<unknown>(
        paidToolPath("/opportunities/match-scores"),
        token,
        {
          method: "POST",
          body: JSON.stringify({ opportunityIds: chunk }),
        },
      );
    } catch (error) {
      if (isProductApiUnavailableError(error)) {
        // Endpoint not deployed yet — badges fall back to local scoring.
        return results;
      }
      throw error;
    }

    const source =
      payload && typeof payload === "object" && !Array.isArray(payload)
        ? (payload as BackendOpportunityRow)
        : {};
    const topLevelEligibilityPolicy =
      typeof source.eligibility_policy === "string"
        ? source.eligibility_policy
        : typeof source.eligibilityPolicy === "string"
          ? source.eligibilityPolicy
          : null;
    const rawScores =
      payload && typeof payload === "object"
        ? (payload as Record<string, unknown>).scores
        : null;
    const scores = Array.isArray(rawScores)
      ? (rawScores as BackendOpportunityRow[])
      : [];

    for (const row of scores) {
      if (!row || row.id === undefined || row.id === null) continue;
      const rawScore = row.match_score ?? row.matchScore ?? row.match ?? 0;
      const eligibilityStatus = normalizeRecommendationEligibilityStatus(
        row.eligibility_status ?? row.eligibilityStatus,
      );
      const policyValue =
        row.eligibility_policy ??
        row.eligibilityPolicy ??
        topLevelEligibilityPolicy;
      results.push({
        id: String(row.id),
        matchScore: Number.isFinite(Number(rawScore)) ? Number(rawScore) : 0,
        matchReasons: coerceReasonLabels(row.match_reasons ?? row.matchReasons),
        matchReasonDetails: toMatchReasons(row),
        matchRisks: normaliseStringArray(row.match_risks ?? row.matchRisks),
        eligibilityStatus,
        eligibilityPolicy: typeof policyValue === "string" ? policyValue : null,
      });
    }
  }

  return results;
}

/**
 * Synchronous cache lookup for a single opportunity (memory or local
 * snapshot). Used to render detail pages instantly on in-app navigation.
 */
export function getCachedOpportunitySync(id: string): Opportunity | null {
  const cached = getCachedOpportunitiesSync();
  return cached?.find((opportunity) => opportunity.id === id) ?? null;
}

export async function getOpportunity(id: string, options: { revalidate?: boolean } = {}): Promise<Opportunity | null> {
  const cached = getCachedOpportunitySync(id);
  if (cached && !options.revalidate) {
    return cached;
  }

  let response: Response;
  try {
    response = await fetch(
      buildBackendUrl(`/opportunities/${encodeURIComponent(id)}`),
      {
        method: "GET",
        credentials: "omit",
        headers: {
          Accept: "application/json",
        },
      },
    );
  } catch (networkError) {
    console.error("Network error fetching opportunity:", networkError);
    throw networkError;
  }

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error(`Opportunity request failed with ${response.status}`);
  }

  const payload = await response.json().catch(() => null);
  const row =
    extractOpportunityRows(payload)[0] ??
    (Array.isArray(payload) ? payload[0] : payload);
  if (!row || typeof row !== "object") {
    return null;
  }

  const opportunity = normaliseOpportunity(row as BackendOpportunityRow);
  if (!opportunity.id || opportunity.id !== id) {
    return null;
  }

  const existing = getCachedOpportunitiesSync();
  const merged = existing
    ? existing.some((item) => item.id === opportunity.id)
      ? existing.map((item) =>
          item.id === opportunity.id ? opportunity : item,
        )
      : [opportunity, ...existing]
    : [opportunity];
  // Merge without refreshing the list timestamp — one row isn't a full sync.
  cachedOpportunities = deduplicateOpportunities(merged);
  persistSnapshot(cachedOpportunities, cachedOpportunitiesAt || Date.now());
  notifyOpportunityListeners(cachedOpportunities);

  return opportunity;
}

export function clearOpportunitiesCache() {
  publicFeedPreview = null;
  pendingPublicFeed = null;
  cachedOpportunities = null;
  cachedOpportunitiesAt = 0;
  try {
    window.localStorage.removeItem(SNAPSHOT_STORAGE_KEY);
  } catch {
    // Storage unavailable — in-memory cache is already cleared.
  }
}
