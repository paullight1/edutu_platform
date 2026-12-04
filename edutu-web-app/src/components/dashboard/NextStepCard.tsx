import { ArrowRight, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { useState } from "react";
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

const control = "min-h-11 rounded px-1 text-start text-sm font-medium text-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand motion-safe:transition-transform motion-safe:duration-100 active:scale-[0.97]";
const rowStyle = "flex min-h-14 w-full items-center justify-between gap-3 rounded px-1 py-3 text-start hover:bg-surface-elevated focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand motion-safe:transition-transform motion-safe:duration-100 active:scale-[0.97]";

export default function NextStepCard({
  id, home, state, applications, today, applicationsFailed, onRetry,
  onContinuePlan, onViewOpportunity, onEditPreferences,
}: NextStepCardProps) {
  const { t, i18n } = useTranslation();
  const [expanded, setExpanded] = useState(false);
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
          <header className="flex min-h-11 items-center justify-between gap-3 border-b border-subtle">
            <h2 className="text-base font-medium">{t("tracker.title")}</h2>
            <Link to="/app/applications" className={control + " inline-flex shrink-0 items-center"}>{t("tracker.viewAll")}</Link>
          </header>
          {applicationsFailed && (
            <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm text-text-secondary">
              <span role="status">{t("tracker.unavailable")}</span>
              <button type="button" onClick={onRetry} className={control}>{t("guidanceHome.retry")}</button>
            </div>
          )}
          <ul className="divide-y divide-border-subtle">
            {visibleRows.map(row => {
              const content = <>
                <span className="min-w-0">
                  <span className="block break-words text-sm font-medium">{row.title || t("myPlan.opportunity")}</span>
                  <span className="block break-words text-sm text-text-secondary">{row.task || t(row.actionKey)}</span>
                  {row.date && <span className="block text-xs leading-5 text-text-muted">{t(row.dateKey, { date: row.date.toLocaleDateString(i18n.language, { month: "short", day: "numeric", year: "numeric" }) })}</span>}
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
          {rows.length > 3 && <button type="button" className={control} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? t("tracker.fewer") : t("tracker.more", { count: rows.length - 3 })}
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
