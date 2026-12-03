import { ChevronRight, X } from "lucide-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { UpcomingDeadline } from "./dashboard/upcomingDeadlines";

interface CalendarStripProps {
  deadlines: UpcomingDeadline[];
  today: Date;
  failed: boolean;
  onRetry: () => void;
  onClose?: () => void;
  limit?: number;
}

const typeLabel = {
  bookmark: "navigation.saved",
  application: "dashboard.agenda.application",
  goal: "dashboard.agenda.goal",
};

export default function CalendarStrip({ deadlines, today, failed, onRetry, onClose, limit = 3 }: CalendarStripProps) {
  const { t, i18n } = useTranslation();
  if (!failed && !deadlines.length) return null;

  const language = i18n?.resolvedLanguage;
  const relative = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
  const thisYear = new Intl.DateTimeFormat(language, { month: "short", day: "numeric" });
  const otherYear = new Intl.DateTimeFormat(language, { month: "short", day: "numeric", year: "numeric" });

  return (
    <section className="dashboard-agenda min-w-0 rounded-xl border border-subtle bg-surface-layer" aria-label={t("dashboard.agenda.title")}>
      <div className="flex min-h-12 items-center justify-between gap-2 px-4">
        <h2 className="m-0 text-base font-medium text-text-primary">{t("dashboard.agenda.title")}</h2>
        {onClose && (
          <button type="button" onClick={onClose} aria-label={t("dashboard.agenda.hide")}
            className="flex h-11 w-11 shrink-0 items-center justify-center text-text-muted hover:text-text-primary">
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      {failed ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3 border-t border-subtle px-4 py-1 text-sm">
          <span role="status" className="text-text-secondary">{t("dashboard.agenda.unavailable")}</span>
          <button type="button" className="min-h-11 text-brand" onClick={onRetry}>{t("dashboard.agenda.retry")}</button>
        </div>
      ) : (
        <ol>
          {deadlines.slice(0, limit).map(item => {
            const date = (item.due.getFullYear() === today.getFullYear() ? thisYear : otherYear).format(item.due);
            const href = !item.sourceId ? "/app/deadlines" : item.type === "goal"
              ? `/app/goals/${encodeURIComponent(item.sourceId)}`
              : `/app/opportunity/${encodeURIComponent(item.sourceId)}`;
            return (
              <li key={item.id} className="border-t border-subtle">
                <Link to={href} state={{ workspaceBack: "previous-entry" }}
                  className="group grid min-h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-start hover:bg-surface-elevated">
                  <span className="min-w-0">
                    <span className="mb-1 flex flex-wrap items-baseline gap-x-2 text-xs text-text-secondary">
                      <time dateTime={item.deadline} className="font-medium">{date}</time>
                      {item.daysUntil <= 7 && (
                        <span className={item.daysUntil < 2 ? "font-medium text-danger" : "font-medium text-brand"}>
                          {relative.format(item.daysUntil, "day")}
                        </span>
                      )}
                      <span>{t(typeLabel[item.type])}</span>
                    </span>
                    <span className="line-clamp-2 break-words text-sm font-medium leading-5 text-text-primary">{item.title}</span>
                  </span>
                  <ChevronRight size={16} className="text-text-muted rtl:rotate-180" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ol>
      )}
      {!failed && deadlines.length > limit && (
        <Link to="/app/deadlines" state={{ workspaceBack: "previous-entry" }}
          className="flex min-h-11 items-center border-t border-subtle px-4 text-sm font-medium text-brand">
          {t("dashboard.agenda.viewAll")}
        </Link>
      )}
    </section>
  );
}
