// Select bounded evidence from the learner's chosen CV. Keep the fields of a role
// or project together so a result stays attached to the right experience.
const sections = {
  experience: ["role", "company", "description", "highlights"],
  education: ["degree", "field", "institution", "highlights"],
  projects: ["name", "description", "technologies"],
  achievements: ["title", "description", "issuer", "date"],
  research: ["title", "institution", "role", "description"],
  publications: ["title", "journal", "date"],
} as const;

// Only explicit upper bounds in the mapped question. A minimum alone is not a cap.
const wordCaps = [
  /\b(?:up to|no more than|at most|max(?:imum)?(?: of)?)\s*[:.]?\s*(\d+(?:,\d{3})*)\s+words?\b/i,
  /\b(\d+(?:,\d{3})*)\s+words?\s+(?:max(?:imum)?|or fewer|or less)\b/i,
  /\bword limit\s*[:=]\s*(\d+(?:,\d{3})*)\b/i,
];
export function statementWordLimit(question: string): number | undefined {
  for (const pattern of wordCaps) {
    const match = pattern.exec(question);
    if (!match) continue;
    const limit = Number(match[1].replace(/,/g, ""));
    if (Number.isSafeInteger(limit) && limit > 0) return limit;
  }
  return undefined;
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 500) : "";
}

const commonWords = new Set("a an and are as at be by for from how in is it of on or our the this to us we what with you your".split(" "));

function terms(value: string) {
  return new Set((value.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}+#-]*/gu) ?? [])
    .filter(term => !commonWords.has(term)));
}

export function statementCvEvidence(raw: unknown, question: string, listing: string) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const cv = raw as Record<string, unknown>;
  const evidence: Record<string, unknown> = {};
  const questionTerms = terms(question);
  const listingTerms = terms(listing);
  const score = (value: string) => [...terms(value)].reduce((total, term) =>
    total + (questionTerms.has(term) ? 3 : 0) + (listingTerms.has(term) ? 1 : 0), 0);
  const list = (value: unknown, limit: number) => Array.isArray(value)
    ? value.map(text).filter(Boolean).map(value => ({ value, score: score(value) }))
        .sort((a, b) => b.score - a.score).slice(0, limit).map(item => item.value) : [];
  const summary = text(cv.summary);
  if (summary) evidence.summary = summary;
  const skills = list(cv.skills, 12);
  if (skills.length) evidence.skills = skills;
  for (const [section, keys] of Object.entries(sections)) {
    const items = cv[section];
    if (!Array.isArray(items)) continue;
    const candidates: { facts: Record<string, string | string[]>; score: number }[] = [];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const facts: Record<string, string | string[]> = {};
      for (const key of keys) {
        const value = key === "highlights" || key === "technologies" ? list(item[key], 3) : text(item[key]);
        if (value.length) facts[key] = value;
      }
      if (Object.keys(facts).length) candidates.push({ facts, score: score(Object.values(facts).flat().join(" ")) });
    }
    if (candidates.length) evidence[section] = candidates.sort((a, b) => b.score - a.score).slice(0, 3).map(item => item.facts);
  }
  return Object.keys(evidence).length ? evidence : undefined;
}
