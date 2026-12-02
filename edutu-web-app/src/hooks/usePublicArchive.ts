import { useEffect, useState } from "react";
import { fetchPublicArchive } from "../services/opportunities";
import type { Opportunity } from "../types/opportunity";

type Page = { data: Opportunity[]; total: number };
type State = Page & { key: string; error: string | null };
const pending = new Map<string, Promise<Page>>();

export function usePublicArchive(
  page: number,
  category: string,
  query: string,
) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<State | null>(null);
  const term = query.trim();
  const key = JSON.stringify([page, category, term, revision]);
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(
      () => {
        let request = pending.get(key);
        if (!request) {
          request = fetchPublicArchive(page, category, term).finally(() =>
            pending.delete(key),
          );
          pending.set(key, request);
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
  }, [page, category, term, key]);
  const current = state?.key === key ? state : null;
  return {
    data: current?.data ?? [],
    total: current?.total ?? 0,
    loading: !current,
    error: current?.error ?? null,
    refresh: () => setRevision((value) => value + 1),
  };
}
