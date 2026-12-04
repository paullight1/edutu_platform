import { useEffect, useState } from "react";
import { fetchPublicArchive } from "../services/opportunities";
import type { Opportunity } from "../types/opportunity";

type Page = { data: Opportunity[]; total: number };
type State = Page & { key: string; error: string | null };
const pending = new Map<string, Promise<Page>>();

// Back navigation and repeated category taps can reuse the same public page
// for the API's 30-second freshness window. Search terms stay out of this cache.
const recentPages = new Map<string, { result: Page; expiresAt: number }>();

export function usePublicArchive(
  page: number,
  category: string,
  query: string,
) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<State | null>(null);
  const term = query.trim();
  const pageKey = JSON.stringify([page, category, term]);
  const key = JSON.stringify([pageKey, revision]);
  const cached = recentPages.get(pageKey);
  const fresh = cached && cached.expiresAt > Date.now() ? cached.result : null;
  useEffect(() => {
    if (fresh) return;
    let active = true;
    const timer = window.setTimeout(
      () => {
        let request = pending.get(pageKey);
        if (!request) {
          request = fetchPublicArchive(page, category, term).then(result => {
            if (!term) {
              recentPages.delete(pageKey);
              recentPages.set(pageKey, { result, expiresAt: Date.now() + 30_000 });
              if (recentPages.size > 16) recentPages.delete(recentPages.keys().next().value!);
            }
            return result;
          }).finally(() => pending.delete(pageKey));
          pending.set(pageKey, request);
        }
        request.then(
          (result) => {
            if (active) setState({ ...result, key, error: null });
          },
          () => {
            if (active)
              setState({
                data: [],
                total: 0,
                key,
                error: "Opportunities are temporarily unavailable.",
              });
          },
        );
      },
      term ? 200 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [page, category, term, key, pageKey, fresh]);
  const current = fresh ?? (state?.key === key ? state : null);
  return {
    data: current?.data ?? [],
    total: current?.total ?? 0,
    loading: !current,
    error: fresh || state?.key !== key ? null : state.error,
    refresh: () => {
      recentPages.delete(pageKey);
      setRevision(value => value + 1);
    },
  };
}
