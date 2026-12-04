import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarDays, Check, Circle, ExternalLink, Loader2 } from "lucide-react";
import { useAuth as useClerkAuth } from "@clerk/clerk-react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { useAuth as useAppAuth } from "../hooks/useAuth";
import { normalizeExternalUrl } from "../lib/externalUrl";
import { isOpportunityExpired } from "../services/opportunities";
import { useAnalytics } from "../hooks/useAnalytics";
import ImageWithFallback from "./ImageWithFallback";
import { StateView, useScreenState } from "./state";
import {
  getOpportunityJourney,
  confirmApplication,
  markApplicationOpened,
  recordJourneyOutcome,
  updateJourneyTask,
  type OpportunityOutcome,
  type OpportunityJourneyView,
} from "../services/opportunityJourneys";

function stringValue(value: unknown, fallback: string) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function formatDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? null
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export default function MyPlanDetailPage() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const { getToken } = useClerkAuth();
  const { user } = useAppAuth();
  const activeKey = user?.id && id ? `${user.id}:${id}` : null;
  const activeKeyRef = useRef<string | null>(activeKey);
  activeKeyRef.current = activeKey;
  const [loaded, setLoaded] = useState<{
    key: string;
    value: OpportunityJourneyView;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [savingTask, setSavingTask] = useState<string | null>(null);
  const [savingLifecycle, setSavingLifecycle] = useState(false);
  const [mutationMessage, setMutationMessage] = useState<string | null>(null);
  const loadSequence = useRef(0);
  const loadController = useRef<AbortController | null>(null);
  const taskController = useRef<AbortController | null>(null);
  const lifecycleController = useRef<AbortController | null>(null);
  const mutationSequence = useRef(0);
  const { trackEvent } = useAnalytics();
  const item = loaded?.key === activeKey ? loaded.value : null;

  const loadJourney = useCallback(async () => {
    const key = activeKeyRef.current;
    if (!key || !user?.id || !id) {
      setLoaded(null);
      setLoading(false);
      return;
    }
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    const sequence = ++loadSequence.current;
    const isCurrent = () =>
      !controller.signal.aborted &&
      loadSequence.current === sequence &&
      activeKeyRef.current === key;
    setLoading(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error(t("myPlan.signInToView"));
      if (!isCurrent()) return;
      const value = await getOpportunityJourney(id, token, { signal: controller.signal });
      if (!isCurrent()) return;
      if (value.journey.id !== id) {
        throw new Error(t("myPlan.unavailableTitle"));
      }
      setLoaded({ key, value });
    } catch (caught) {
      if (isCurrent()) {
        setLoaded(null);
        setError(caught);
      }
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [getToken, id, t, user?.id]);

  useEffect(() => {
    loadController.current?.abort();
    taskController.current?.abort();
    lifecycleController.current?.abort();
    loadSequence.current += 1;
    mutationSequence.current += 1;
    setLoaded(null);
    setError(null);
    setMutationMessage(null);
    setSavingTask(null);
    setSavingLifecycle(false);
    if (!activeKey) {
      setLoading(false);
      return;
    }
    void loadJourney();
    return () => {
      loadController.current?.abort();
      taskController.current?.abort();
      lifecycleController.current?.abort();
      loadSequence.current += 1;
      mutationSequence.current += 1;
    };
  }, [activeKey, loadJourney]);

  const screenState = useScreenState({ data: item, loading, error });

  const toggleTask = async (taskId: string, completed: boolean) => {
    const target = item;
    const key = activeKeyRef.current;
    if (!target || !key || target.journey.id !== id) return;
    taskController.current?.abort();
    const controller = new AbortController();
    taskController.current = controller;
    const sequence = ++mutationSequence.current;
    const isCurrent = () =>
      !controller.signal.aborted &&
      mutationSequence.current === sequence &&
      activeKeyRef.current === key;
    setSavingTask(taskId);
    try {
      const token = await getToken();
      if (!token) throw new Error(t("myPlan.signInToUpdate"));
      if (!isCurrent()) return;
      const task = target.tasks.find((candidate) => candidate.id === taskId);
      const updated = await updateJourneyTask(target.journey.id, taskId, {
        expectedVersion: target.journey.version,
        status: completed ? "pending" : "completed",
      }, token, { signal: controller.signal });
      if (!isCurrent() || updated.journey.id !== target.journey.id) return;
      setLoaded({ key, value: updated });
      if (task?.required && !completed) trackEvent("required_task_completed", { journeyId: target.journey.id, taskId });
    } catch (caught) {
      if (isCurrent()) {
        setMutationMessage(caught instanceof Error && /conflict|version|changed/i.test(caught.message)
          ? t("myPlan.updatedElsewhere")
          : t("myPlan.updateFailed"));
        void loadJourney();
      }
    } finally {
      if (activeKeyRef.current === key) setSavingTask(current => current === taskId ? null : current);
    }
  };

  const mutateLifecycle = async (action: "opened" | "confirmed" | OpportunityOutcome) => {
    const target = item;
    const key = activeKeyRef.current;
    if (!target || !key || target.journey.id !== id || savingLifecycle) return;
    lifecycleController.current?.abort();
    const controller = new AbortController();
    lifecycleController.current = controller;
    const sequence = ++mutationSequence.current;
    const isCurrent = () =>
      !controller.signal.aborted &&
      mutationSequence.current === sequence &&
      activeKeyRef.current === key;
    setSavingLifecycle(true);
    setMutationMessage(null);
    try {
      const token = await getToken();
      if (!token) throw new Error(t("myPlan.signInToUpdate"));
      if (!isCurrent()) return;
      const updated = action === "opened"
        ? await markApplicationOpened(target.journey.id, target.journey.version, token, { signal: controller.signal })
        : action === "confirmed"
          ? await confirmApplication(target.journey.id, target.journey.version, token, { signal: controller.signal })
          : await recordJourneyOutcome(target.journey.id, target.journey.version, action, token, { signal: controller.signal });
      if (!isCurrent() || updated.journey.id !== target.journey.id) return;
      setLoaded({ key, value: updated });
      if (action === "opened") trackEvent("application_opened", { journeyId: target.journey.id, opportunityId: target.journey.opportunityId });
      if (action === "confirmed") trackEvent("application_submitted_self_reported", { journeyId: target.journey.id, opportunityId: target.journey.opportunityId });
      if (action !== "opened" && action !== "confirmed") trackEvent("outcome_recorded", { journeyId: target.journey.id, outcome: action });
    } catch (caught) {
      if (isCurrent()) {
        setMutationMessage(caught instanceof Error && /conflict|version|changed/i.test(caught.message) ? t("myPlan.updatedElsewhere") : t("myPlan.updateFailed"));
        void loadJourney();
      }
    } finally {
      if (activeKeyRef.current === key) setSavingLifecycle(false);
    }
  };

  if (screenState.kind === "loading") {
    return <main className="min-h-[100dvh] bg-surface-body px-4 py-8 sm:px-6 lg:px-8"><div className="mx-auto h-96 max-w-3xl animate-pulse rounded-3xl bg-surface-layer" /></main>;
  }

  if (screenState.kind === "error" || !item) {
    return <main className="min-h-[100dvh] bg-surface-body px-4 py-8 sm:px-6 lg:px-8"><div className="mx-auto max-w-3xl rounded-[20px] border border-danger/20 bg-danger/5"><StateView state={{ kind: "error", cause: "server" }} flow="applied" sceneSize={140} title={t("myPlan.unavailableTitle")} body={t("myPlan.unavailableBody")} actionLabel={t("myPlan.retry")} onRetry={() => void loadJourney()} /></div></main>;
  }

  const title = stringValue(item.opportunity.title, t("myPlan.opportunity"));
  const organization = stringValue(item.opportunity.organization, "");
  const deadline = formatDate(stringValue(item.opportunity.deadline, "") || stringValue(item.opportunity.close_date, ""));
  const image = stringValue(
    item.opportunity.image,
    stringValue(item.opportunity.image_url, stringValue(item.opportunity.cover_image, "")),
  );
  const imageFallback = stringValue(item.opportunity.imageFallback, "");
  const category = stringValue(item.opportunity.category, "Opportunity");
  const listing = item.opportunity;
  const closed = isOpportunityExpired({
    status: stringValue(listing.status, ""),
    deadline: stringValue(listing.close_date ?? listing.closeDate ?? listing.deadline, ""),
  });
  const providerUrl = closed ? undefined : normalizeExternalUrl(listing.verifiedProviderUrl ?? listing.verified_provider_url);
  const sourceUrl = normalizeExternalUrl(listing.sourceUrl ?? listing.source_url)
    ?? normalizeExternalUrl(listing.applyUrl ?? listing.apply_url ?? listing.application_url);
  const destination = providerUrl || sourceUrl;
  const readyToOpen = item.nextAction.key === "open_application";


  return (
    <main className="min-h-[100dvh] bg-surface-body px-4 pb-24 pt-6 sm:px-6 lg:px-8 lg:pt-10">
      <div className="mx-auto max-w-3xl">
        <header className="relative -mx-4 min-h-[330px] overflow-hidden border-b border-subtle sm:mx-0 sm:min-h-[390px] sm:rounded-[20px] sm:border">
          <ImageWithFallback src={image} fallbackSrc={imageFallback} alt={`${title} cover image`} category={category} className="absolute inset-0 h-full w-full object-cover" fallbackClassName="absolute inset-0 h-full w-full" />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/70 to-slate-950/10" aria-hidden="true" />
          <div className="absolute inset-0 bg-gradient-to-r from-slate-950/85 via-slate-950/25 to-transparent" aria-hidden="true" />
          <div className="relative flex min-h-[330px] flex-col justify-end px-4 pb-7 pt-24 sm:min-h-[390px] sm:p-8">
          <p className="text-sm font-semibold capitalize text-blue-300">{t(`myPlan.states.${item.journey.state}`, { defaultValue: item.journey.state.replace(/_/g, " ") })}</p>
          <h1 className="mt-3 max-w-2xl font-display text-3xl font-semibold leading-tight tracking-[-0.04em] text-white drop-shadow-sm sm:text-5xl">{title}</h1>
          {organization ? <p className="mt-3 text-base text-slate-200">{organization}</p> : null}
          <div className="mt-5 flex flex-wrap gap-4 text-sm text-slate-300">
            {deadline ? <span className="inline-flex items-center gap-2"><CalendarDays size={15} aria-hidden="true" /> {t("myPlan.deadline", { date: deadline })}</span> : null}
            <span>{t("myPlan.stepsComplete", { completed: item.progress.completedRequired, total: item.progress.totalRequired })}</span>
          </div>
          </div>
        </header>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link className="rounded-xl border border-subtle px-4 py-3 text-sm font-semibold text-brand" to={`/app/copilot/${item.journey.opportunityId}`}>Prepare application materials</Link>
          <Link className="rounded-xl border border-subtle px-4 py-3 text-sm font-semibold" to={`/app/cv?opportunityId=${item.journey.opportunityId}`}>Tailor CV</Link>
        </div>

        <section className="mt-8">
          <div className="flex items-end justify-between gap-4">
            <div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand">{t("myPlan.nextStep")}</p><h2 className="mt-2 text-2xl font-semibold tracking-[-0.03em] text-text-primary">{stringValue(item.nextAction?.label, t("myPlan.keepMoving"))}</h2></div>
            <span className="text-sm font-semibold text-text-muted">{Math.round(item.progress.percent)}%</span>
          </div>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-surface-elevated"><div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${Math.max(0, Math.min(100, item.progress.percent))}%` }} /></div>
        </section>

        <section className="mt-9 rounded-[20px] border border-subtle bg-surface-layer p-5 shadow-soft sm:p-7" aria-labelledby="plan-tasks-title">
          <h2 id="plan-tasks-title" className="text-lg font-semibold text-text-primary">{t("myPlan.preparationSteps")}</h2>
          <div className="mt-5 divide-y divide-subtle">
            {item.tasks.map((task) => {
              const completed = task.status === "completed";
              const saving = savingTask === task.id;
              return <button key={task.id} type="button" onClick={() => void toggleTask(task.id, completed)} disabled={saving} className="flex w-full items-start gap-4 py-4 text-left first:pt-0 last:pb-0 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${completed ? "border-brand bg-brand text-white" : "border-subtle text-text-muted"}`}>{saving ? <Loader2 size={14} className="animate-spin" /> : completed ? <Check size={15} /> : <Circle size={13} />}</span>
                <span className="min-w-0"><span className={`block text-sm font-semibold ${completed ? "text-text-muted line-through" : "text-text-primary"}`}>{task.title}</span><span className="mt-1 block text-xs text-text-muted">{task.required ? t("myPlan.required") : t("myPlan.optional")} · {completed ? t("myPlan.completed") : t("myPlan.markComplete")}</span></span>
              </button>;
            })}
          </div>
        </section>

        {mutationMessage ? <p role="status" className="mt-4 rounded-xl bg-surface-layer px-4 py-3 text-sm text-text-secondary">{mutationMessage}</p> : null}
        {readyToOpen && destination ? (
          <a href={destination} target="_blank" rel="noopener noreferrer" onClick={providerUrl ? () => void mutateLifecycle("opened") : undefined} className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
            {providerUrl ? t("myPlan.openApplication") : `Read source · ${new URL(destination).hostname}`} <ExternalLink size={15} aria-hidden="true" />
          </a>
        ) : null}
        {item.nextAction.key === "confirm_application" || (readyToOpen && !providerUrl && item.journey.state === "ready_to_apply") ? (
          <button type="button" disabled={savingLifecycle} onClick={() => void mutateLifecycle("confirmed")} className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white disabled:opacity-60">
            {savingLifecycle ? <Loader2 size={16} className="animate-spin" /> : null}{t("myPlan.confirmSubmitted")}
          </button>
        ) : null}
        {item.nextAction.key === "update_outcome" ? (
          <div className="mt-5 flex flex-wrap gap-2" aria-label={t("myPlan.recordOutcome")}>
            {(["offer", "rejected", "withdrawn", "no_response", "expired"] as OpportunityOutcome[]).map((outcome) => <button key={outcome} type="button" disabled={savingLifecycle} onClick={() => void mutateLifecycle(outcome)} className="min-h-10 rounded-xl border border-subtle bg-surface-layer px-3 text-sm font-medium text-text-primary disabled:opacity-60">{t(`myPlan.outcomes.${outcome}`)}</button>)}
          </div>
        ) : null}
      </div>
    </main>
  );
}
