export type OpportunityDifficulty = 'Easy' | 'Medium' | 'Hard';
export type OpportunitySource = 'admin' | 'n8n' | 'manual' | 'import';
// Keep this list identical to the backend classifier and the home discovery
// catalog. Legacy ingestion labels are normalized to one of these values.
export type OpportunityCanonicalCategory =
  | 'scholarships'
  | 'internships'
  | 'programs'
  | 'fellowships'
  | 'grants'
  | 'graduate_programs'
  | 'bootcamps'
  | 'events'
  | 'other';

export type DeadlineConfidence = 'explicit' | 'inferred' | 'rolling' | 'unknown';

/** Eligibility verdict attached by the recommendation service. */
export type OpportunityEligibilityStatus = 'matched' | 'unknown' | 'ineligible';

/** Versioned contract for recommendation rows checked against the profile. */
export const PROFILE_CHECKED_ELIGIBILITY_POLICY = 'profile_checked_v1' as const;

export interface OpportunityTrust {
  verificationStatus: string;
  lastVerifiedAt: string | null;
  deadlineConfidence: DeadlineConfidence | null;
  deadlineNeedsReview?: boolean;
  verificationMethod: string | null;
  sourceDomain: string | null;
}

export type MatchReasonKind =
  | 'field'
  | 'interest'
  | 'category'
  | 'location'
  | 'remote'
  | 'experience'
  | 'goal'
  | 'education'
  | 'semantic'
  | 'behavior'
  | 'deadline'
  | 'hidden_gem';

export interface MatchReason {
  kind: MatchReasonKind;
  /** Plain-English explanation shown to the user, e.g. "Matches your interest in AI". */
  label: string;
  /** Contribution this reason made to the raw match score. */
  points: number;
}

export interface Opportunity {
  id: string;
  title: string;
  organization: string;
  category: string;
  canonicalCategory?: OpportunityCanonicalCategory;
  deadline?: string | null;
  location: string;
  description: string;
  requirements: string[];
  benefits: string[];
  applicationProcess: string[];
  image?: string | null;
  /**
   * True when `image` is the generated branded share card (which renders the
   * opportunity title into the artwork) rather than a real scraped/source
   * image. Consumers that overlay their own title should suppress it in this
   * case to avoid the title appearing twice.
   */
  imageIsShareCard?: boolean;
  match: number;
  /**
   * Profile fit only (0-100), with no behavioral adjustment. `match` is the
   * feed-ordering score and absorbs engagement signals — including the
   * impression-fatigue penalty for items shown repeatedly without a tap — so
   * it drifts for reasons that have nothing to do with how competitive the
   * user is. Anything answering "can I actually win this?" reads matchFit.
   * Absent on responses from servers older than this field.
   */
  matchFit?: number;
  difficulty?: OpportunityDifficulty | null;
  applicants?: string;
  successRate?: string;
  applyUrl?: string;
  shareImageUrl?: string | null;
  lastUpdated?: string;
  aiSummary?: string;
  matchReasons?: string[];
  matchRisks?: string[];
  matchReasonDetails?: MatchReason[];
  aiTags?: string[];

  // Admin-relevant fields
  source?: OpportunitySource;
  externalId?: string;
  tags?: string[];
  isRemote?: boolean;
  featured?: boolean;
  featuredRank?: number;
  stipend?: number;
  currency?: string;
  /**
   * Cost to apply, persisted on `metadata.application_fee`. `isFree === true`
   * means explicitly free; `amount` is the fee when known. When both are null (or
   * absent) the fee is unknown and the UI renders nothing — never guess.
   */
  applicationFee?: {
    isFree: boolean | null;
    amount: number | null;
    currency: string | null;
  } | null;
  eligibility?: Record<string, unknown>;
  /** Present on recommendation rows after the server eligibility gate runs. */
  eligibilityStatus?: OpportunityEligibilityStatus;
  eligibilityPolicy?: string;
  openDate?: string | null;
  createdAt?: string;
  createdBy?: string;

  // Analytics metadata
  viewCount?: number;
  applyCount?: number;
  bookmarkCount?: number;

  // Roadmap / preparation steps
  roadmap?: Array<{ id?: string; title: string; description?: string }>;

  /** Curated public verification evidence; internal verifier fields stay private. */
  trust?: OpportunityTrust | null;
}

export interface OpportunityFilters {
  category?: string;
  location?: string;
  isRemote?: boolean;
  featured?: boolean;
  minMatch?: number;
  tags?: string[];
  search?: string;
  sortBy?: 'match' | 'deadline' | 'createdAt' | 'viewCount';
  sortOrder?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}
