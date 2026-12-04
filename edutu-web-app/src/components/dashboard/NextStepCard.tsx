import { ArrowRight, CalendarDays, ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { useId, useState } from "react";
import type { ApplicationRecord } from "../../services/applications";
import { buildApplicationQueue } from "./applicationQueue";
import { useTranslation } from "react-i18next";
import type { OpportunityHomeView } from "../../services/opportunityHome";

export interface NextStepCardProps {
  id?: string;
  home: OpportunityHomeView | null;
  state: "loading" | "ready" | "error";
  applications: ApplicationRecord[];
  today: Date;
  applicationsFailed?: boolean;
  applicationsLoading?: boolean;
  onRetry?: () => void;
  onContinuePlan: (journeyId: string) => void;
  onViewOpportunity: (opportunityId: string) => void;
  onEditPreferences: () => void;
}

function isCurrent(
  item: OpportunityHomeView["recommendations"][number],
): boolean {
  if (item.eligibilityStatus === "ineligible") return false;
  if (item.daysUntilDeadline !== null) return item.daysUntilDeadline >= 0;
  if (!item.deadline) return true;
  if (/^\d{4}-\d{2}-\d{2}$/.test(item.deadline)) {
    const now = new Date();
    const localToday = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
    ].join("-");
    return item.deadline >= localToday;
  }
  return (
    Number.isNaN(Date.parse(item.deadline)) ||
    Date.parse(item.deadline) >= Date.now()
  );
}

const control = "min-h-11 rounded px-1 text-start text-sm font-medium text-text-link focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand motion-safe:transition-transform motion-safe:duration-100 active:scale-[0.97]";
const rowStyle = "flex min-h-14 w-full items-center justify-between gap-3 rounded px-1 py-3 text-start hover:bg-surface-elevated focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand motion-safe:transition-transform motion-safe:duration-100 active:scale-[0.97]";

export default function NextStepCard({
  id, home, state, applications, today, applicationsFailed, applicationsLoading, onRetry,
  onContinuePlan, onViewOpportunity, onEditPreferences,
}: NextStepCardProps) {
  const { t, i18n } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const rows = buildApplicationQueue(applications, home?.activePursuits ?? [], today);
  const tracked = new Set(applications.map(app => app.opportunity_id));
  const recommendation = home?.recommendations.find(item => !tracked.has(item.id) && isCurrent(item));
  const visibleRows = expanded ? rows : rows.slice(0, 3);
  if (!rows.length && !recommendation && !applicationsFailed) return null;

  return (
    <section id={id} tabIndex={-1} aria-label={t(rows.length || applicationsFailed ? "tracker.title" : "guidanceHome.eyebrow")}
      className="min-w-0 rounded-xl border border-subtle bg-surface-layer px-4 py-2 text-text-primary">
      {rows.length || applicationsFailed ? (
        <>
          <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
            <div className="flex min-w-0 items-center gap-3">
              <svg viewBox="0 0 36 36" width="36" height="36" fill="none" aria-hidden="true"
                className="shrink-0 text-brand" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round">
                <path d="M3.5 12V8a2 2 0 0 1 2-2H14l3 4h11a2 2 0 0 1 2 2v15H4z" className="fill-surface-brand" />
                <path d="m10 17 1-13 15 1-1 17z" className="fill-surface" />
                <path d="m15 9 7 .5m-7 3 5 .4" />
                <path d="M3.5 14h27a2 2 0 0 1 2 2l-2 12a2 2 0 0 1-2 1.7h-22a2 2 0 0 1-2-1.8z" className="fill-surface-brand" />
                <path d="m11 21 2 2 4-4m3 3h5" />
              </svg>
              <div className="min-w-0">
                <h2 className="text-lg font-medium leading-tight tracking-tight">{t("tracker.title")}</h2>
                {applicationsFailed && <p role="status" className="mt-1 text-sm leading-5 text-text-secondary">
                  {t(applicationsLoading ? "tracker.refreshing" : "tracker.unavailable")}
                </p>}
              </div>
            </div>
            {!applicationsFailed && <Link to="/app/applications" className={control + " inline-flex items-center gap-1"}>
              {t("tracker.viewAll")}<ChevronRight size={16} aria-hidden="true" className="rtl:rotate-180" />
            </Link>}
          </header>
          {applicationsFailed && <div className="flex flex-wrap items-center gap-x-5 gap-y-1 pb-1">
            <Link to="/app/applications" className={control + " inline-flex items-center gap-2 rounded-lg bg-surface-brand px-3"}>
              {t("tracker.viewAll")}<ArrowRight size={16} aria-hidden="true" className="rtl:rotate-180" />
            </Link>
            {onRetry && <button type="button" onClick={onRetry} disabled={applicationsLoading}
              className={control + " inline-flex items-center gap-2 disabled:opacity-60"}>
              <RefreshCw size={15} aria-hidden="true" />{t("guidanceHome.retry")}
            </button>}
          </div>}
          <ul id={listId} className="divide-y divide-border-subtle border-t border-subtle empty:hidden">
            {visibleRows.map(row => {
              const content = <>
                <span className="min-w-0">
                  <span className="block break-words text-base font-medium leading-snug">{row.title || t("myPlan.opportunity")}</span>
                  <span className="mt-0.5 block break-words text-sm text-text-secondary">{row.task || t(row.actionKey)}</span>
                  {row.date && <span className="mt-1 flex items-center gap-1.5 text-xs leading-5 text-text-muted"><CalendarDays size={13} aria-hidden="true" />{t(row.dateKey, { date: row.date.toLocaleDateString(i18n.language, { month: "short", day: "numeric", year: "numeric" }) })}</span>}
                  {Boolean(row.progress?.totalRequired) && <span className="block text-xs leading-5 text-text-muted">{t("myPlan.stepsComplete", { completed: row.progress?.completedRequired, total: row.progress?.totalRequired })}</span>}
                </span>
                <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-text-muted rtl:rotate-180" />
              </>;
              return <li key={row.destination + row.id}>
                {row.destination === "plan"
                  ? <button type="button" className={rowStyle} onClick={() => onContinuePlan(row.id)}>{content}</button>
                  : <Link to={`/app/applications?id=${encodeURIComponent(row.id)}`} className={rowStyle}>{content}</Link>}
              </li>;
            })}
          </ul>
          {rows.length > 3 && <button type="button" className={control + " inline-flex items-center gap-1.5"} aria-controls={listId} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            <ChevronDown size={15} aria-hidden="true" className={expanded ? "rotate-180" : ""} />{expanded ? t("tracker.fewer") : t("tracker.more", { count: rows.length - 3 })}
          </button>}
        </>
      ) : recommendation && state === "ready" ? (
        <>
          <h2 className="pt-2 text-base font-medium">{t("guidanceHome.eyebrow")}</h2>
          <button type="button" className={rowStyle} onClick={() => onViewOpportunity(recommendation.id)}>
            <span className="min-w-0"><span className="block break-words text-sm font-medium">{recommendation.title}</span>
              <span className="text-sm text-text-secondary">{t("guidanceHome.viewOpportunity")}</span></span>
            <ArrowRight size={16} aria-hidden="true" className="shrink-0 rtl:rotate-180" />
          </button>
          {home?.intent?.source === "inferred" && <button type="button" className={control} onClick={onEditPreferences}>{t("guidanceHome.editPreferences")}</button>}
        </>
      ) : null}
    </section>
  );
}
