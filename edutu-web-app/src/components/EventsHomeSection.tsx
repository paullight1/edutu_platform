import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Calendar } from "lucide-react";
import ImageWithFallback from "./ImageWithFallback";
import { fetchEvents } from "../services/events";
import { selectUpcomingEvents } from "../lib/upcomingEvents";
import type { UpcomingDeadline } from "./dashboard/upcomingDeadlines";
import type { EdutuEvent } from "../types/event";

const eventFallbackImage =
  "https://images.pexels.com/photos/3184291/pexels-photo-3184291.jpeg";

function formatEventDate(value?: string | null, language?: string): string {
  if (!value) return "Date coming soon";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date coming soon";

  return date.toLocaleDateString(language, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

interface EventsHomeSectionProps {
  /**
   * `public` matches the landing page's full-bleed editorial sections;
   * `app` drops the outer chrome so it sits inside the dashboard column.
   */
  variant?: "public" | "app";
  /** Places the app shortcut inside the dashboard's desktop priority grid. */
  desktopPriority?: boolean;
  deadlines?: UpcomingDeadline[];
  deadlineState?: "ready" | "loading" | "error";
  today?: Date;
}

export default function EventsHomeSection({
  variant = "public",
  desktopPriority = false,
  deadlines = [],
  deadlineState = "loading",
  today,
}: EventsHomeSectionProps) {
  const { t, i18n } = useTranslation();
  const language = i18n?.language;
  const [eventState, setEventState] = useState<"loading" | "ready" | "error">("loading");
  const [rows, setEvents] = useState<EdutuEvent[]>([]);
  const events = selectUpcomingEvents(rows, { now: Date.now() });
  const isPublic = variant === "public";

  useEffect(() => {
    const controller = new AbortController();

    fetchEvents({ signal: controller.signal, limit: 3, upcoming: true })
      .then((rows) => {
        if (controller.signal.aborted) return;
        setEvents(rows);
        setEventState("ready");
      })
      // Events are supplementary — a failed fetch just hides the section.
      .catch(() => { if (!controller.signal.aborted) setEventState("error"); });

    return () => controller.abort();
  }, []);

  // The public landing page stays editorial and hides an empty events block.
  // In the signed-in app, the calendar shortcut remains available even when
  // there is nothing scheduled yet.
  if (events.length === 0 && isPublic) return null;

  const eventGrid = (items: EdutuEvent[]) => (
    <div
      className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${desktopPriority ? "lg:grid-cols-1" : "lg:grid-cols-3"}`}
    >
      {items.map((event) => (
        <article
          key={event.id}
          className="group overflow-hidden rounded-[18px] border border-subtle bg-surface-layer transition-colors hover:border-brand/40"
        >
          <Link
            to={`/events/${event.slug}`}
            className="block text-text-primary no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
          >
            <div className="relative aspect-[16/9] overflow-hidden bg-surface-elevated">
              <ImageWithFallback
                src={event.imageUrl || eventFallbackImage}
                alt={`${event.title} event cover`}
                className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                fallbackClassName="flex h-full w-full items-center justify-center"
              />
            </div>
            <div className="p-5">
              <h3 className="line-clamp-2 font-display text-lg font-bold leading-[1.2] tracking-[-0.01em] text-text-primary">
                {event.title}
              </h3>
              <p className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-text-secondary">
                <Calendar size={13} className="shrink-0" />
                {formatEventDate(event.startsAt, language)}
              </p>
            </div>
          </Link>
        </article>
      ))}
    </div>
  );

  const viewMore = (
    <Link
      to="/events"
      className="inline-flex items-center gap-2 self-start rounded-xl border border-subtle bg-surface-layer px-5 py-3 text-base font-medium text-text-primary no-underline transition-all duration-200 hover:border-brand/40 hover:text-brand"
    >
      View more <ArrowRight size={16} />
    </Link>
  );

  if (!isPublic) {
    const nextDeadline = deadlines[0];
    const nextEvent = events[0];
    const eventFirst = nextEvent && (!nextDeadline || new Date(nextEvent.startsAt) < nextDeadline.due);
    const remainingEvents = eventFirst ? events.slice(1) : events;
    const ongoing = eventFirst && new Date(nextEvent.startsAt).getTime() <= Date.now();
    let href = "/app/deadlines";
    let summary: string;
    if (eventFirst) {
      href = `/events/${encodeURIComponent(nextEvent.slug)}`;
      summary = `${formatEventDate(nextEvent.startsAt, language)} · ${nextEvent.title}`;
    } else if (nextDeadline) {
      const date = nextDeadline.daysUntil <= 1
        ? new Intl.RelativeTimeFormat(language, { numeric: "auto" }).format(nextDeadline.daysUntil, "day")
        : nextDeadline.due.toLocaleDateString(language, { month: "short", day: "numeric", ...(nextDeadline.due.getFullYear() !== today?.getFullYear() ? { year: "numeric" } : {}) });
      summary = t("dashboard.calendar.due", { date, title: nextDeadline.title, defaultValue: "Due {{date}} · {{title}}" });
    } else if (eventState === "error" || deadlineState === "error") {
      summary = t("dashboard.calendar.error", { defaultValue: "Some dates couldn’t load. Open your calendar." });
    } else if (eventState === "loading" || deadlineState === "loading") {
      summary = t("dashboard.calendar.loading", { defaultValue: "Checking upcoming dates…" });
    } else {
      summary = t("dashboard.calendar.empty", { defaultValue: "No upcoming dates. Save an opportunity to track its deadline." });
    }
    return (
      <section
        aria-labelledby="home-calendar-heading"
        className={
          desktopPriority ? "flex flex-col gap-5 lg:contents" : "space-y-5"
        }
      >
        <Link
          to={href}
          aria-label={`${t("dashboard.calendar.title", { defaultValue: "Calendar and upcoming dates" })}. ${summary}`}
          className={`group relative flex min-h-[82px] items-center gap-3 rounded-xl border border-subtle bg-surface-layer p-4 text-start text-text-primary no-underline transition hover:border-brand/40 hover:bg-surface-elevated active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${
            desktopPriority
              ? "lg:col-span-1 lg:min-h-[160px] lg:flex-col lg:items-start lg:gap-2.5 lg:p-4"
              : ""
          }`}
        >
          <svg viewBox="0 0 52 48" fill="none" stroke="currentColor" strokeWidth="1.8"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"
            className={`h-12 w-12 shrink-0 text-brand-600 dark:text-brand-400 ${desktopPriority ? "lg:h-10 lg:w-10" : ""}`}>
            <g transform="rotate(-6 26 24)">
              <rect x="8" y="11" width="37" height="30" rx="4" fill="currentColor" fillOpacity=".16" />
              <rect x="5" y="8" width="37" height="30" rx="4" className="fill-surface" />
              <path d="M5 17h37V12a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4Z" fill="currentColor" fillOpacity=".24" />
              <path d="M14 5v7m18-7v7M12 23h4m5 0h4m-13 7h4" />
              <circle cx="33" cy="29" r="7" fill="currentColor" stroke="none" />
              <path d="m30 29 2 2 4-4" className="stroke-surface" />
            </g>
          </svg>
          <span className="min-w-0 flex-1 lg:flex lg:flex-col">
            <span
              id="home-calendar-heading"
              className="block font-display text-base font-medium tracking-tight lg:text-lg"
            >
              {ongoing ? t("dashboard.calendar.live", { defaultValue: "Happening now" }) : eventFirst ? t("dashboard.calendar.event", { defaultValue: "Next event" }) : t("dashboard.calendar.title", { defaultValue: "Calendar & upcoming" })}
            </span>
            <span className="mt-0.5 block text-sm leading-5 text-text-secondary lg:line-clamp-2">
              {summary}
            </span>
            {desktopPriority ? (
              <span className="mt-auto hidden pt-4 text-xs font-semibold text-brand-600 lg:block">
                {eventFirst ? t("dashboard.calendar.view", { defaultValue: "View event" }) : t("dashboard.calendar.open", { defaultValue: "Open calendar" })}
              </span>
            ) : null}
          </span>
          <ArrowRight
            size={18}
            className={`shrink-0 text-brand-500 transition-transform group-hover:translate-x-0.5 rtl:rotate-180 ${
              desktopPriority ? "lg:absolute lg:right-5 lg:top-5" : ""
            }`}
          />
        </Link>

        {remainingEvents.length > 0 ? (
          <div className={desktopPriority ? "lg:col-span-1" : ""}>
            <div className="mb-4 flex items-end justify-between gap-4">
              <h2 className="font-display text-lg font-bold tracking-tight text-text-primary">
                {t("dashboard.calendar.events")}
              </h2>
              <Link
                to="/events"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand no-underline transition hover:gap-2"
              >
                View all <ArrowRight size={14} />
              </Link>
            </div>
            {eventGrid(remainingEvents)}
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <section
      className="border-t border-subtle px-4 py-20 sm:px-6 sm:py-28"
      aria-labelledby="home-events-heading"
    >
      <div className="mx-auto max-w-[1200px]">
        <div className="mb-10 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl">
            <h2
              id="home-events-heading"
              className="font-display text-3xl font-bold leading-[1.1] tracking-[-0.02em] text-text-primary sm:text-4xl"
            >
              Upcoming <span className="text-brand">events</span>
            </h2>
            <p className="mt-4 text-lg leading-[1.55] text-text-secondary">
              Live sessions, workshops, and application clinics you can join.
            </p>
          </div>
          {viewMore}
        </div>
        {eventGrid(events)}
      </div>
    </section>
  );
}
