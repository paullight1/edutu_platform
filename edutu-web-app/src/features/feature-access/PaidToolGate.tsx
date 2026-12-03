import { useEffect, useRef, type ReactNode } from "react";
import { useAuth } from "@clerk/clerk-react";
import { Link, useNavigate } from "react-router-dom";
import { LockKeyhole, Sparkles } from "lucide-react";
import {
  WorkspaceIllustration,
  type WorkspaceScene,
} from "../workspace/WorkspaceIllustration";
import { usePaywall } from "../../hooks/usePaywall";
import { useModuleAccess } from "./useModuleAccess";
import { Loading } from "../workspace/shared";
import "../workspace/workspace.css";
import "../workspace/tools.css";

const previews: Record<
  string,
  { title: string; description: string; action: string; scene: WorkspaceScene }
> = {
  "Saved searches and alerts": {
    title: "Saved search alerts",
    description:
      "Save your search and get notified when new opportunities match.",
    action: "Unlock alerts",
    scene: "search",
  },
  "Document analysis": {
    title: "Your documents, together",
    description: "Keep CVs, transcripts and application files ready to use.",
    action: "Unlock documents",
    scene: "documents",
  },
  "Goals and preparation plans": {
    title: "Plan your application goals",
    description:
      "Set goals, choose due dates and track each step of your preparation.",
    action: "Unlock goals",
    scene: "goals",
  },
  "Application Copilot": {
    title: "Prepare this application",
    description: "Work through its checklist, essays and application strategy.",
    action: "Unlock Copilot",
    scene: "plans",
  },
  "AI Coach": {
    title: "Ask Edutu",
    description:
      "Get personal guidance to find the right opportunity, strengthen your application and plan your next move.",
    action: "Unlock AI Coach for personalized guidance",
    scene: "plans",
  },
  "AI opportunity preparation": {
    title: "Prepare with AI",
    description:
      "Check your fit, choose a next step, review documents and build a preparation plan.",
    action: "Unlock AI preparation",
    scene: "plans",
  },
  "Personalized opportunity recommendations": {
    title: "Your next best matches",
    description:
      "Unlock profile-based opportunity rankings, fit insights and reasons behind each match.",
    action: "Unlock personalized matches",
    scene: "goals",
  },
  "CV Builder": {
    title: "Build a CV that shows your strengths",
    description:
      "Create and manage your CV, with premium designs available on a paid plan.",
    action: "Unlock CV Builder",
    scene: "documents",
  },
};

interface PaidToolGateProps {
  feature: string;
  children: ReactNode;
  moduleKey?: string;
  /** Some modules use server metering instead of requiring a subscription. */
  paidByDefault?: boolean;
  onClose?: () => void;
}

/** Keeps configured module locks aligned with plan-based page access. */
export function PaidToolGate({
  feature,
  children,
  moduleKey,
  paidByDefault = true,
  onClose,
}: PaidToolGateProps) {
  const { isLoaded, isSignedIn } = useAuth();
  const navigate = useNavigate();
  const { billing, billingLoading, openPaywall, refreshBilling } = usePaywall();
  const module = useModuleAccess(moduleKey);

  if (moduleKey && module.loading) {
    return <Loading label="Checking feature access…" />;
  }

  if (module.access === "disabled") {
    return (
      <LockedFeature
        feature={feature}
        message="This feature is temporarily unavailable. Check back later."
      />
    );
  }

  const requiresPaidPlan = paidByDefault || module.access === "pro";
  if (!requiresPaidPlan) return <>{children}</>;

  if (!isLoaded || (isSignedIn && billingLoading && !billing)) {
    return <Loading label="Checking your plan…" />;
  }

  if (isSignedIn && billing?.planTier !== "none" && billing?.isPro) {
    return <>{children}</>;
  }

  if (feature === "AI Coach") {
    return (
      <CoachAccessState
        unverified={Boolean(isSignedIn && !billing)}
        retry={() => void refreshBilling()}
        close={onClose ?? (() => navigate("/dashboard"))}
      />
    );
  }

  if (isSignedIn && !billing) {
    return (
      <LockedFeature feature={feature} accessUnverified>
        <p role="alert" className="tool-access-error">
          We couldn’t verify your access. Check your connection and try again.
        </p>
        <button
          className="feature-button secondary"
          onClick={() => void refreshBilling()}
        >
          Check access again
        </button>
      </LockedFeature>
    );
  }

  const info = previewFor(feature);
  const handleUnlock = () => {
    openPaywall({
      feature,
      reason: `Unlock ${feature.toLowerCase()} with an Edutu paid plan.`,
    });
  };
  return (
    <LockedFeature feature={feature}>
      <button className="feature-button" onClick={handleUnlock}>
        {info.action}
      </button>
    </LockedFeature>
  );
}

function CoachAccessState({
  unverified,
  retry,
  close,
}: {
  unverified: boolean;
  retry: () => void;
  close: () => void;
}) {
  const primary = useRef<HTMLDivElement>(null);
  useEffect(() => {
    primary.current
      ?.querySelector<HTMLElement>("[data-coach-primary]")
      ?.focus({ preventScroll: true });
  }, [unverified]);
  return (
    <section className="feature-workspace tool-page">
      <div className="tool-locked tool-locked--coach" data-feature="AI Coach">
        <img
          className="coach-mascot"
          src="/illustrations/ai-coach-mascot.svg"
          alt=""
        />
        <div ref={primary} className="tool-locked-content">
          <h2>{unverified ? "Coach access is unavailable" : "AI Coach"}</h2>
          <p>
            {unverified
              ? "Check your connection and try again."
              : "Included with a paid plan."}
          </p>
          {unverified ? (
            <>
              <button
                type="button"
                data-coach-primary
                className="feature-button"
                onClick={retry}
              >
                Retry access
              </button>
              <button
                type="button"
                className="feature-button secondary"
                onClick={close}
              >
                Close
              </button>
            </>
          ) : (
            <>
              <Link
                data-coach-primary
                className="feature-button"
                to="/app/opportunities"
              >
                Explore opportunities
              </Link>
              <Link className="feature-button secondary" to="/upgrade">
                View plans
              </Link>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function LockedFeature({
  feature,
  message,
  children,
  accessUnverified = false,
}: {
  accessUnverified?: boolean;
  feature: string;
  message?: string;
  children?: ReactNode;
}) {
  const info = previewFor(feature);

  if (feature === "AI opportunity preparation") {
    return (
      <section className="tool-page rounded-2xl border border-subtle bg-surface-layer p-4">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-500/10 text-brand-600">
            <Sparkles size={19} aria-hidden="true" />
          </span>
          <h2 className="text-base font-semibold text-text-primary">
            {info.title}
          </h2>
        </div>
        <p className="mb-4 mt-2 text-sm leading-5 text-text-muted">
          {message || "Check your fit and build a clear application plan."}
        </p>
        <div className="flex flex-col gap-2 [&>.feature-button]:w-full [&>.feature-button]:justify-center">
          {children}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
          <span className="inline-flex items-center gap-1.5">
            <LockKeyhole size={12} aria-hidden="true" />
            {message
              ? "Check back later"
              : accessUnverified
                ? "Access check unavailable"
                : "Included with a paid plan"}
          </span>
          {!message && (
            <Link className="font-medium text-text-link" to="/app/wallet">
              View my plan
            </Link>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="workspace-access" data-feature={feature}>
      <div className="workspace-access-art">
        <WorkspaceIllustration scene={info.scene} />
      </div>
      <div className="workspace-access-copy">
        {!message && !accessUnverified && (
          <p className="workspace-access-plan">
            <LockKeyhole size={14} aria-hidden="true" /> Included with a paid
            plan
          </p>
        )}
        <h2>{info.title}</h2>
        <p>{message || info.description}</p>
        <div className="workspace-access-actions">
          {children}
          {!message && !accessUnverified && (
            <Link to="/app/wallet">View my plan</Link>
          )}
        </div>
      </div>
    </section>
  );
}

function previewFor(feature: string): (typeof previews)[string] {
  return (
    previews[feature] || {
      title: feature,
      description: "Keep your preparation in one place.",
      action: "View plans",
      scene: "plans",
    }
  );
}
