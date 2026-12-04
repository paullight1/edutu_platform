import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  fetchDashboardCatalog, getCachedDashboardCatalog, isOpportunityExpired,
} from "../../services/opportunities";
import type { Opportunity } from "../../types/opportunity";
import DashboardOpportunityCard from "./DashboardOpportunityCard";

interface Props {
  dismissedIds: ReadonlySet<string>;
  onBrowse: () => void;
  onOpen: (opportunity: Opportunity) => void;
  onRetryMatches: () => void;
}

export default function DashboardCatalogFallback({ dismissedIds, onBrowse, onOpen, onRetryMatches }: Props) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<Opportunity[]>(getCachedDashboardCatalog);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => {
    setAttempt(value => value + 1);
    onRetryMatches();
  }, [onRetryMatches]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    setLoadState("loading");
    fetchDashboardCatalog(controller.signal).then(result => {
      if (!active) return;
      setRows(result);
      setLoadState("ready");
    }).catch(() => {
      if (active) setLoadState("failed");
    }).finally(() => window.clearTimeout(timeout));
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt]);

  useEffect(() => {
    window.addEventListener("online", refresh);
    return () => window.removeEventListener("online", refresh);
  }, [refresh]);

  const visible = rows.filter(row => row?.id
    && !dismissedIds.has(row.id)
    && (!row.status || row.status.toLowerCase() === "active")
    && !isOpportunityExpired(row)
  ).slice(0, 6);
  const action = "min-h-11 rounded-lg px-2 text-sm font-medium text-brand-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 active:scale-[0.97]";
  return (
    <section aria-labelledby="dashboard-catalog-heading">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 id="dashboard-catalog-heading" className="text-lg font-medium text-text-primary lg:text-2xl">
          {t("dashboard.sections.exploreOpportunities")}
        </h2>
        <button type="button" onClick={onBrowse} className={action}>{t("dashboard.browseAll")}</button>
      </div>
      {visible.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map(row => <DashboardOpportunityCard key={row.id} opportunity={row} variant="list" showMatch={false} onOpen={onOpen} />)}
        </div>
      ) : (
        <p role="status" className="text-sm text-text-secondary">
          {t(loadState === "loading" ? "dashboard.catalogFallback.loading" :
            loadState === "failed" ? "dashboard.catalogFallback.unavailable" : "dashboard.catalogFallback.empty")}
        </p>
      )}
      <button type="button" className={action} onClick={refresh}>{t("dashboard.catalogFallback.refresh")}</button>
    </section>
  );
}
