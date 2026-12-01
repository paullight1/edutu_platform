import { requestProductApi, type GetAuthToken } from '@edutu/core/src/services/productApi';
import type { CVData } from '@edutu/core/src/types/cv';

/**
 * The editor endpoint is the owner-scoped source of truth for a saved mobile
 * CV. Keep this shape local to Auto Apply: the normal CV screen still owns the
 * richer UserCV model, while this flow only needs a safe read/create mapping.
 */
export type AutoApplyEditorCv = {
  id: string;
  name: string;
  data: CVData;
  templateId?: string | null;
  updatedAt?: string;
};

export type TailorSource = 'ai' | 'fallback' | 'unknown';

export type AutoApplyTailorDraft = {
  sourceCv: AutoApplyEditorCv;
  tailoredCv: CVData;
  matchScore?: number;
  improvements: string[];
  matchedKeywords: string[];
  missingKeywords: string[];
  source: TailorSource;
};

type TailorApiResponse = {
  tailored_cv?: CVData;
  tailoredCv?: CVData;
  match_score?: number;
  matchScore?: number;
  improvements?: unknown;
  matched_keywords?: unknown;
  matchedKeywords?: unknown;
  missing_keywords?: unknown;
  missingKeywords?: unknown;
  source?: unknown;
};

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
}

function normalizeSource(value: unknown): TailorSource {
  return value === 'ai' || value === 'fallback' ? value : 'unknown';
}

/** Keep names readable and within the editor's 150-character validation. */
export function buildTailoredCvName(sourceName: string, opportunityTitle?: string): string {
  const source = sourceName.trim() || 'CV';
  const target = opportunityTitle?.trim();
  const suffix = target ? ` · ${target}` : ' · Tailored copy';
  return `${source}${suffix}`.slice(0, 150);
}

/**
 * Load an owner-scoped editor CV. Do not fall back to a local copy here: an
 * Auto Apply CV must be visible to the API worker when the attempt starts.
 */
export async function loadAutoApplyEditorCv(
  cvId: string,
  getToken: GetAuthToken,
): Promise<AutoApplyEditorCv> {
  const response = await requestProductApi<AutoApplyEditorCv>(
    `/cv/editor/${encodeURIComponent(cvId)}`,
    {},
    getToken,
    12_000,
    { throwOnError: true },
  );
  if (!response?.id || !response.name || !response.data) {
    throw new Error('The selected CV could not be loaded.');
  }
  return response;
}

/**
 * Ask the API to tailor the source for this exact opportunity. The opportunity
 * id is always sent even when a title is available; the server can therefore
 * load authoritative listing context instead of trusting scraped client copy.
 */
export async function tailorAutoApplyCv(options: {
  sourceCv: AutoApplyEditorCv;
  opportunityId: string;
  opportunityTitle?: string;
  getToken: GetAuthToken;
}): Promise<AutoApplyTailorDraft> {
  const response = await requestProductApi<TailorApiResponse>(
    '/cv/ai/tailor',
    {
      method: 'POST',
      body: JSON.stringify({
        cvId: options.sourceCv.id,
        opportunityId: options.opportunityId,
      }),
    },
    options.getToken,
    45_000,
    { throwOnError: true },
  );
  const tailoredCv = response?.tailored_cv || response?.tailoredCv;
  if (!tailoredCv) throw new Error('The tailoring draft was empty.');
  return {
    sourceCv: options.sourceCv,
    tailoredCv,
    matchScore: typeof response.match_score === 'number'
      ? response.match_score
      : typeof response.matchScore === 'number' ? response.matchScore : undefined,
    improvements: strings(response.improvements),
    matchedKeywords: strings(response.matched_keywords ?? response.matchedKeywords),
    missingKeywords: strings(response.missing_keywords ?? response.missingKeywords),
    source: normalizeSource(response.source),
  };
}

/**
 * Create a distinct CV through the owner-scoped editor API. This is a create,
 * never an update, so the original remains available for other opportunities.
 */
export async function saveAutoApplyTailoredCv(options: {
  name: string;
  sourceCv: AutoApplyEditorCv;
  tailoredCv: CVData;
  getToken: GetAuthToken;
}): Promise<AutoApplyEditorCv> {
  const response = await requestProductApi<AutoApplyEditorCv>(
    '/cv/editor',
    {
      method: 'POST',
      body: JSON.stringify({
        name: options.name.trim(),
        data: options.tailoredCv,
        templateId: options.sourceCv.templateId ?? null,
      }),
    },
    options.getToken,
    15_000,
    { throwOnError: true },
  );
  if (!response?.id) throw new Error('The tailored CV could not be saved.');
  return {
    ...response,
    name: response.name || options.name.trim(),
    data: response.data || options.tailoredCv,
    templateId: response.templateId ?? options.sourceCv.templateId ?? null,
  };
}

/**
 * Rank a saved CV against the opportunity title without claiming that a
 * keyword count predicts acceptance. This is only a starting-point hint; the
 * learner still chooses the source and reviews every AI change.
 */
export function cvTitleMatchCount(cv: AutoApplyEditorCv, opportunityTitle?: string): number {
  const terms = new Set(
    (opportunityTitle || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((term) => term.length > 3),
  );
  if (!terms.size) return 0;
  const content = JSON.stringify(cv.data || {}).toLowerCase();
  return [...terms].filter((term) => content.includes(term)).length;
}

