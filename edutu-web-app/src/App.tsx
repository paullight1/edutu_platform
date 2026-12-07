import { PaidToolGate } from "./features/feature-access/PaidToolGate";
import {
  isWorkspaceFeatureEnabled,
  type WorkspaceFeature,
} from "./features/workspace/release";
import {
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useState,
} from "react";
import { lazyWithRetry as lazy } from "./lib/lazyWithRetry";
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { useAuth as useClerkAuth } from "@clerk/clerk-react";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import AppWorkspaceShell from "./components/AppWorkspaceShell";
import ReleaseUpdateNotice from "./components/ReleaseUpdateNotice";
import PublicEditorialShell from "./components/PublicEditorialShell";
import GoogleOneTapGate from "./components/GoogleOneTapGate";
import ScrollToTop from "./components/ScrollToTop";
import DeadlineReminders from "./components/DeadlineReminders";
import InstallAppPrompt from "./components/InstallAppPrompt";
import CookieConsent from "./components/CookieConsent";
import PageSuspense from "./components/PageSuspense";
import { consumePostAuthRedirect } from "./lib/auth";
import { initializeCapacitor } from "./lib/capacitor";
import { verifyAdminAccess } from "./lib/adminAccess";
import { useAuth as useAppAuth } from "./hooks/useAuth";
import { getDocsUrl, isExternalDocsUrl } from "./lib/apiProductUrls";
import { useAbsoluteSessionTimeout } from "./hooks/useAbsoluteSessionTimeout";
import { parseEdutuDeepLink } from "./features/community-calls/deepLinks";
import { scheduleAuthChunkPrefetch } from "./lib/authWarmup";

const AuthScreen = lazy(() => import("./components/AuthScreen"));
const AuthCallback = lazy(() => import("./components/AuthCallback"));
const ApplicationsPage = lazy(() => import("./components/ApplicationsPage"));
const ApplicationFollowUpPrompt = lazy(() => import("./components/ApplicationFollowUpPrompt"));
const MyPlanPage = lazy(() => import("./components/MyPlanPage"));
const MyPlanDetailPage = lazy(() => import("./components/MyPlanDetailPage"));
const Dashboard = lazy(() => import("./components/Dashboard"));
const PersonalizationScreen = lazy(
  () => import("./components/PersonalizationScreen"),
);
const LandingPageV3 = lazy(() => import("./components/LandingPageV3"));
const OpportunitiesPage = lazy(() => import("./components/OpportunitiesPage"));
const SubmitOpportunityPage = lazy(
  () => import("./components/SubmitOpportunityPage"),
);
const OpportunityDetailFetcher = lazy(
  () => import("./components/OpportunityDetailFetcher"),
);
const OpportunitySharePage = lazy(
  () => import("./components/OpportunitySharePage"),
);
const EventsPage = lazy(() => import("./components/EventsPage"));
const EventDetailPage = lazy(() => import("./components/EventDetailPage"));
const AboutPage = lazy(() => import("./components/AboutPage"));
const WhatWeBelievePage = lazy(() => import("./components/WhatWeBelievePage"));
const ImpactPage = lazy(() => import("./components/ImpactPage"));
const EdutuForYouPage = lazy(() => import("./components/EdutuForYouPage"));
const WhatsNewPage = lazy(() => import("./components/WhatsNewPage"));
const EdutuForYouStoryPage = lazy(
  () => import("./components/EdutuForYouStoryPage"),
);
const UpgradePage = lazy(() => import("./components/UpgradePage"));
const CommunityPage = lazy(
  () => import("./features/community/CommunityPublicRouter"),
);
const CommunityAppRouter = lazy(
  () => import("./features/community/CommunityAppRouter"),
);
const CommunityDeepLinkRedirect = lazy(
  () => import("./features/community/CommunityDeepLinkRedirect"),
);
const CommunityCallPage = lazy(
  () => import("./features/community-calls/CommunityCallPage"),
);
const BlogPage = lazy(() => import("./components/BlogPage"));
const BlogPostPage = lazy(() => import("./components/BlogPostPage"));
const PrivacyPolicyPage = lazy(() => import("./components/PrivacyPolicyPage"));
const TermsPage = lazy(() => import("./components/TermsPage"));
const CareersPage = lazy(() => import("./components/CareersPage"));
const HelpCenterPage = lazy(() => import("./components/HelpCenterPage"));
const MentorPage = lazy(() => import("./components/MentorPage"));
const MentorDashboardPage = lazy(
  () => import("./components/MentorDashboardPage"),
);
const CommunityWorkspaceObservers = lazy(
  () => import("./components/CommunityWorkspaceObservers"),
);
const DownloadPage = lazy(() => import("./components/DownloadPage"));
const ScholarshipApiPage = lazy(
  () => import("./components/ScholarshipApiPage"),
);
const DevelopersLandingPage = lazy(
  () => import("./components/DevelopersLandingPage"),
);
const DeveloperDashboardPage = lazy(
  () => import("./components/DeveloperDashboardPage"),
);
const DeveloperDocsPage = lazy(() => import("./components/DeveloperDocsPage"));
const DeadlinesPage = lazy(() => import("./components/DeadlinesPage"));
const ProfilePage = lazy(() => import("./components/ProfilePage"));
const NotificationsPage = lazy(() => import("./components/NotificationsPage"));
const SavedPage = lazy(() => import("./components/SavedPage"));
const SettingsPage = lazy(() => import("./components/SettingsPage"));

const CoachPage = lazy(() => import("./features/ai-coach/CoachPage"));
const CoachSheet = lazy(() => import("./features/ai-coach/CoachSheet"));
const CvPage = lazy(() => import("./features/cv/CvPage"));
const DocumentsPage = lazy(() => import("./features/documents/DocumentsPage"));
const MessagingSettingsPage = lazy(() => import("./components/MessagingSettingsPage"));
const SavedSearchesPage = lazy(() => import("./features/saved-searches/SavedSearchesPage"));
const GoalsPage = lazy(() => import("./features/goals/GoalsPage"));
const CopilotPage = lazy(() => import("./features/copilot/CopilotPage"));
const WalletPage = lazy(() => import("./features/wallet/WalletPage"));

function CopilotEntryRedirect() {
  const location = useLocation();
  const opportunityId = new URLSearchParams(location.search).get("opportunityId");
  return <Navigate replace to={opportunityId ? `/app/copilot/${encodeURIComponent(opportunityId)}` : "/app/my-plan"} state={location.state}/>;
}

function LegacyWorkspaceRedirect() {
  const {pathname,search,hash}=useLocation();
  return <Navigate to={`/app${pathname}${search}${hash}`} replace />;
}

const workspaceAccessPolicies: Partial<
  Record<
    WorkspaceFeature,
    { title: string; moduleKey?: string; paidByDefault: boolean }
  >
> = {
  coach: { title: "AI Coach", moduleKey: "chat", paidByDefault: true },
  cv: { title: "CV Builder", moduleKey: "cv", paidByDefault: false },
  copilot: {
    title: "Application Copilot",
    moduleKey: "copilot",
    paidByDefault: true,
  },
  documents: { title: "Document analysis", paidByDefault: true },
  goals: {
    title: "Goals and preparation plans",
    moduleKey: "roadmaps",
    paidByDefault: true,
  },
  "saved-searches": {
    title: "Saved searches and alerts",
    moduleKey: "savedSearches",
    paidByDefault: true,
  },
};

// Remount private feature state when the authenticated account changes.
function FeatureWorkspaceRoute({ children }: { children: ReactNode }) {
  const {pathname} = useLocation();
  const feature = pathname.split("/")[2] as WorkspaceFeature;
  const enabled = isWorkspaceFeatureEnabled(feature);
  const policy = workspaceAccessPolicies[feature];
  const content = policy ? (
    <PaidToolGate
      feature={policy.title}
      moduleKey={policy.moduleKey}
      paidByDefault={policy.paidByDefault}
    >
      {children}
    </PaidToolGate>
  ) : (
    children
  );
  const {userId} = useClerkAuth();
  return <AppWorkspaceRoute key={`${userId || "signed-out"}:${pathname}`}>{enabled ? content : <div className="p-8">This feature is currently unavailable.</div>}</AppWorkspaceRoute>;
}

const ADMIN_PORTAL_URL =
  import.meta.env.VITE_ADMIN_URL || "https://admin.edutu.org";
const DOCS_SITE_URL = getDocsUrl();
// When the Next.js marketing site is live, set VITE_MARKETING_URL (e.g.
// https://www.edutu.org) and the public marketing routes redirect there.
const MARKETING_SITE_URL = import.meta.env.VITE_MARKETING_URL || "";

type AdminGateState =
  | { status: "checking"; message?: string }
  | { status: "allowed"; url: string }
  | { status: "denied"; message: string };

export type Screen =
  | "landing"
  | "auth"
  | "dashboard"
  | "opportunities"
  | "saved"
  | "applied"
  | "profile"
  | "settings"
  | "notifications"
  | "privacy"
  | "help"
  | "personalization"
  | "achievements"
  | "creator-apply"
  | "creator-dashboard"
  | "creator-create"
  | "deadlines"
  | "about"
  | "blog";

function buildAdminPortalUrl(
  location: ReturnType<typeof useLocation>,
): string | null {
  try {
    const base = new URL(ADMIN_PORTAL_URL, window.location.origin);

    if (import.meta.env.PROD && base.protocol !== "https:") {
      return null;
    }

    const requestedAdminPath = location.pathname
      .replace(/^\/admin\/?/, "")
      .replace(/^\/+/, "");
    const basePath = base.pathname.replace(/\/+$/, "");
    base.pathname = requestedAdminPath
      ? `${basePath}/${requestedAdminPath}`.replace(/\/{2,}/g, "/")
      : basePath || "/";
    base.search = location.search;
    base.hash = location.hash;

    return base.toString();
  } catch {
    return null;
  }
}

function AdminAccessDenied({ message }: { message: string }) {
  const navigate = useNavigate();

  return (
    <PublicEditorialShell>
      <div className="flex min-h-[calc(100dvh-180px)] items-center justify-center px-6 py-12">
        <div className="w-full max-w-md rounded-[28px] border border-slate-200 bg-white p-6 text-left shadow-sm dark:border-white/10 dark:bg-slate-950">
          <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-300">
            <ShieldAlert className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950 dark:text-white">
            Admin access denied
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300">
            {message}
          </p>
          <div className="mt-7 grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="inline-flex items-center justify-center gap-2 rounded-2xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/5"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Go back
            </button>
            <button
              type="button"
              onClick={() => navigate("/dashboard", { replace: true })}
              className="rounded-2xl bg-slate-950 px-4 py-3 text-sm font-semibold text-white transition hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
            >
              Open dashboard
            </button>
          </div>
        </div>
      </div>
    </PublicEditorialShell>
  );
}

function AdminPortalGate() {
  const location = useLocation();
  const { isLoaded, isSignedIn, getToken } = useClerkAuth();
  const [gate, setGate] = useState<AdminGateState>({
    status: "checking",
    message: "Checking admin access",
  });

  useEffect(() => {
    let isActive = true;

    async function verifyAccess() {
      if (!isLoaded || !isSignedIn) return;

      const nextUrl = buildAdminPortalUrl(location);
      if (!nextUrl) {
        setGate({
          status: "denied",
          message:
            "The admin portal URL is not configured safely. Contact the Edutu team before trying again.",
        });
        return;
      }

      try {
        const token = await getToken();

        if (!token) {
          throw new Error("Missing authenticated session token");
        }

        await verifyAdminAccess(token);

        if (!isActive) return;
        setGate({ status: "allowed", url: nextUrl });
        window.location.assign(nextUrl);
      } catch {
        if (!isActive) return;
        setGate({
          status: "denied",
          message:
            "This account is signed in, but it does not have permission to open Edutu admin.",
        });
      }
    }

    void verifyAccess();

    return () => {
      isActive = false;
    };
  }, [getToken, isLoaded, isSignedIn, location]);

  if (!isLoaded) {
    return (
      <PublicEditorialShell>
        <div className="flex min-h-[calc(100dvh-180px)] items-center justify-center">
          <div className="flex items-center gap-3 border-b border-slate-200 pb-4 text-sm text-slate-600 dark:border-white/10 dark:text-slate-300">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-brand-500/25 border-t-brand-500" />
            Checking session
          </div>
        </div>
      </PublicEditorialShell>
    );
  }

  if (!isSignedIn) {
    return (
      <Navigate
        to="/auth?mode=sign-in"
        replace
        state={{
          from: {
            pathname: location.pathname,
            search: location.search,
            hash: location.hash,
          },
        }}
      />
    );
  }

  if (gate.status === "denied") {
    return <AdminAccessDenied message={gate.message} />;
  }

  return (
    <PublicEditorialShell>
      <div className="flex min-h-[calc(100dvh-180px)] items-center justify-center px-6 text-center">
        <div className="max-w-sm">
          <div className="mx-auto mb-4 h-12 w-12 animate-spin rounded-full border-4 border-brand-500/25 border-t-brand-500" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
            {gate.status === "allowed"
              ? "Opening the admin portal"
              : gate.message || "Checking admin access"}
          </p>
        </div>
      </div>
    </PublicEditorialShell>
  );
}

function ProtectedRoute({ children }: { children: ReactNode }) {
  const location = useLocation();
  const { isLoaded, isSignedIn } = useClerkAuth();

  if (!isLoaded) {
    return (
      <PublicEditorialShell>
        <div className="flex min-h-[calc(100dvh-180px)] items-center justify-center">
          <div className="flex items-center gap-3 border-b border-slate-200 pb-4 text-sm text-slate-600 dark:border-white/10 dark:text-slate-300">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-brand-500/25 border-t-brand-500" />
            Checking membership
          </div>
        </div>
      </PublicEditorialShell>
    );
  }

  if (!isSignedIn) {
    return (
      <Navigate
        to="/auth?mode=sign-in"
        replace
        state={{
          from: {
            pathname: location.pathname,
            search: location.search,
            hash: location.hash,
          },
        }}
      />
    );
  }

  return children;
}

function DocsRedirect() {
  // The in-app docs fallback is a router path; hosted docs are cross-origin.
  if (!isExternalDocsUrl()) {
    return <Navigate to={DOCS_SITE_URL} replace />;
  }

  return <ExternalDocsRedirect />;
}

function ExternalDocsRedirect() {
  useEffect(() => {
    window.location.replace(DOCS_SITE_URL);
  }, []);

  return (
    <PublicEditorialShell>
      <div className="flex min-h-[calc(100dvh-180px)] items-center justify-center px-6 text-center">
        <div className="max-w-sm">
          <div className="mx-auto mb-4 h-12 w-12 animate-spin rounded-full border-4 border-brand-500/25 border-t-brand-500" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
            Opening Scholarship Engine docs
          </p>
        </div>
      </div>
    </PublicEditorialShell>
  );
}

/**
 * When VITE_MARKETING_URL is set (i.e. the Next.js marketing site is live),
 * redirect public marketing routes there so there is ONE marketing surface.
 * Until then, render the in-app fallback page so nothing breaks.
 */
function MarketingRedirect({
  path,
  fallback,
}: {
  path: string;
  fallback: ReactNode;
}) {
  useEffect(() => {
    if (!MARKETING_SITE_URL) return;
    try {
      window.location.replace(new URL(path, MARKETING_SITE_URL).toString());
    } catch {
      // invalid URL — fall through to the in-app page
    }
  }, [path]);

  if (!MARKETING_SITE_URL) {
    return <>{fallback}</>;
  }

  return (
    <PublicEditorialShell>
      <div className="flex min-h-[calc(100dvh-180px)] items-center justify-center px-6 text-center">
        <div className="max-w-sm">
          <div className="mx-auto mb-4 h-12 w-12 animate-spin rounded-full border-4 border-brand-500/25 border-t-brand-500" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
            Opening Edutu
          </p>
        </div>
      </div>
    </PublicEditorialShell>
  );
}

function UserDashboardPage() {
  const navigate = useNavigate();
  const { user } = useAppAuth();

  const openOpportunity = useCallback(
    (opportunity: { id?: string }) => {
      if (!opportunity?.id) return;
      // Hand the row to the detail route so it paints without refetching.
      navigate(`/app/opportunity/${opportunity.id}`, {
        state: { opportunity },
      });
    },
    [navigate],
  );

  const openAppRoute = useCallback(
    (screen: string) => {
      if (screen === "opportunities" || screen.startsWith("opportunities?")) {
        navigate(`/app/${screen}`);
        return;
      }

      if (
        screen === "deadlines" ||
        screen === "saved" ||
        screen === "applied" ||
        screen === "profile"
      ) {
        if (screen === "applied") {
          navigate("/app/applications");
          return;
        }
        navigate(`/app/${screen}`);
        return;
      }

      if (screen === "home") {
        navigate("/dashboard");
      }
    },
    [navigate],
  );

  return (
    <>
      <Dashboard
        key={user?.id ?? "guest"}
        user={user}
        releaseUpdateNotice={user?.id ? <ReleaseUpdateNotice userId={user.id} /> : null}
        onOpportunityClick={openOpportunity}
        onViewAllOpportunities={() => navigate("/app/opportunities")}
        onNavigate={openAppRoute}
        embeddedDesktopShell
      />
    </>
  );
}

function AppWorkspaceRoute({ children }: { children: ReactNode }) {
  return (
    <ProtectedRoute>
      <AppWorkspaceShell>{children}</AppWorkspaceShell>
    </ProtectedRoute>
  );
}

function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const coachOpen = location.pathname === "/app/coach";
  const savedBackground = location.state?.coachBackground;
  const coachBackground = savedBackground && savedBackground.pathname !== "/app/coach"
    ? savedBackground
    : { ...location, pathname: "/dashboard", search: "", hash: "", state: null, key: "coach-home" };
  const { isSignedIn, userId } = useClerkAuth();
  const { signOut } = useAppAuth();

  useAbsoluteSessionTimeout(signOut);

  useEffect(() => {
    if (isSignedIn) return;

    return scheduleAuthChunkPrefetch(() => {
      void import("./components/AuthScreen").catch(() => {});
    });
  }, [isSignedIn]);

  // Route native deep links into the SPA and install the shared mobile
  // keyboard lifecycle for both Capacitor and the web app.
  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void initializeCapacitor({
      isDarkMode:
        typeof document !== "undefined" &&
        document.documentElement.classList.contains("dark"),
      onDeepLink: (url) => {
        const path = parseEdutuDeepLink(url);
        if (!disposed && path) navigate(path);
      },
    }).then((nextCleanup) => {
      if (disposed) nextCleanup();
      else cleanup = nextCleanup;
    });
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [navigate]);

  const handleGetStarted = useCallback(() => {
    navigate(
      isSignedIn ? "/dashboard" : "/auth?mode=sign-in&screen=full",
    );
  }, [isSignedIn, navigate]);
  const handleAuthSuccess = useCallback(
    (_userData: unknown) => {
      navigate(consumePostAuthRedirect("/dashboard"), { replace: true });
    },
    [navigate],
  );

  return (
    <>
      <ScrollToTop />
      <GoogleOneTapGate />
      {isSignedIn ? <DeadlineReminders /> : null}
      {isSignedIn ? <Suspense fallback={null}><ApplicationFollowUpPrompt key={userId} /></Suspense> : null}
      {location.pathname === "/app/community" ||
      location.pathname.startsWith("/app/community/") ? (
        <Suspense fallback={null}>
          <CommunityWorkspaceObservers />
        </Suspense>
      ) : null}
      <Suspense fallback={<PageSuspense />}>
        <Routes location={coachOpen ? coachBackground : location}>
          <Route
            path="/"
            element={<LandingPageV3 onGetStarted={handleGetStarted} />}
          />
          <Route
            path="/dashboard"
            element={
              <AppWorkspaceRoute>
                <UserDashboardPage />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/app/home"
            element={
              <AppWorkspaceRoute>
                <UserDashboardPage />
              </AppWorkspaceRoute>
            }
          />
          <Route path="/opportunities" element={<OpportunitiesPage />} />
          <Route
            path="/app/opportunities"
            element={
              <AppWorkspaceRoute>
                <OpportunitiesPage embedded />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/app/submit-opportunity"
            element={
              <AppWorkspaceRoute>
                <SubmitOpportunityPage />
              </AppWorkspaceRoute>
            }
          />
          <Route path="/events" element={<EventsPage />} />
          <Route path="/events/:slugOrId" element={<EventDetailPage />} />
          <Route path="/mentor" element={<MentorPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/impact" element={<ImpactPage />} />
          <Route path="/edutuforyou" element={<EdutuForYouPage />} />
          <Route path="/whats-new" element={<WhatsNewPage />} />
          <Route
            path="/edutuforyou/stories/:slug"
            element={<EdutuForYouStoryPage />}
          />
          <Route path="/upgrade" element={<UpgradePage />} />
          <Route path="/pro" element={<Navigate to="/upgrade" replace />} />
          <Route path="/what-we-believe" element={<WhatWeBelievePage />} />
          <Route
            path="/beliefs"
            element={<Navigate to="/what-we-believe" replace />}
          />
          <Route
            path="/our-belief"
            element={<Navigate to="/what-we-believe" replace />}
          />
          <Route
            path="/discussions/*"
            element={
              <ProtectedRoute>
                <CommunityDeepLinkRedirect />
              </ProtectedRoute>
            }
          />
          <Route path="/community/*" element={<CommunityPage />} />
          <Route
            path="/app/community/*"
            element={
              <AppWorkspaceRoute>
                <CommunityAppRouter />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/communities/calls/:callId"
            element={
              <ProtectedRoute>
                <CommunityCallPage />
              </ProtectedRoute>
            }
          />
          <Route path="/blog" element={<BlogPage />} />
          <Route path="/blog/:slug" element={<BlogPostPage />} />
          <Route path="/privacy" element={<PrivacyPolicyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          {/* Mobile app.config supportUrl points here; /privacy is the single legal/contact hub. */}
          <Route path="/support" element={<Navigate to="/privacy" replace />} />
          <Route path="/careers" element={<CareersPage />} />
          <Route path="/help" element={<HelpCenterPage />} />
          <Route path="/app/help" element={<Navigate to="/help" replace />} />
          <Route path="/download" element={<DownloadPage />} />
          <Route path="/docs" element={<DocsRedirect />} />
          <Route
            path="/scholarship-engine"
            element={
              <MarketingRedirect
                path="/scholarship-api"
                fallback={<ScholarshipApiPage />}
              />
            }
          />
          <Route
            path="/scholarship-api"
            element={
              <MarketingRedirect
                path="/scholarship-api"
                fallback={<Navigate to="/scholarship-engine" replace />}
              />
            }
          />
          <Route
            path="/developers"
            element={
              <MarketingRedirect
                path="/scholarship-api"
                fallback={<DevelopersLandingPage />}
              />
            }
          />
          <Route path="/developers/docs" element={<DeveloperDocsPage />} />
          <Route
            path="/dashboard/developer"
            element={
              <ProtectedRoute>
                <DeveloperDashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/mentor/dashboard"
            element={
              <ProtectedRoute>
                <MentorDashboardPage />
              </ProtectedRoute>
            }
          />
          {["coach", "cv", "documents", "saved-searches", "goals", "copilot", "wallet"].map(path => <Route key={path} path={`/${path}`} element={<LegacyWorkspaceRedirect />} />)}
          <Route path="/chat" element={<Navigate to="/app/coach" replace />} />
          <Route path="/app/chat" element={<Navigate to="/app/coach" replace />} />
          <Route path="/goals/:id" element={<LegacyWorkspaceRedirect />} />
          <Route path="/copilot/:id" element={<LegacyWorkspaceRedirect />} />
          <Route path="/app/coach" element={<FeatureWorkspaceRoute><CoachPage /></FeatureWorkspaceRoute>} />
          <Route path="/app/cv" element={<FeatureWorkspaceRoute><CvPage /></FeatureWorkspaceRoute>} />
          <Route path="/app/ai-tools" element={<Navigate to="/app/cv?tools=1" replace />} />
          <Route path="/app/documents" element={<FeatureWorkspaceRoute><DocumentsPage /></FeatureWorkspaceRoute>} />
          <Route path="/app/saved-searches" element={<FeatureWorkspaceRoute><SavedSearchesPage /></FeatureWorkspaceRoute>} />
          <Route path="/app/goals" element={<FeatureWorkspaceRoute><GoalsPage /></FeatureWorkspaceRoute>} />
          <Route path="/app/goals/:id" element={<FeatureWorkspaceRoute><GoalsPage /></FeatureWorkspaceRoute>} />
          <Route path="/app/copilot" element={<CopilotEntryRedirect />} />
          <Route path="/app/copilot/:id" element={<FeatureWorkspaceRoute><CopilotPage /></FeatureWorkspaceRoute>} />
          <Route path="/app/wallet" element={<FeatureWorkspaceRoute><WalletPage /></FeatureWorkspaceRoute>} />
          <Route path="/opportunities/:id" element={<OpportunityDetailFetcher onBack={() => navigate("/app/opportunities")} />} />
          <Route
            path="/templates"
            element={<Navigate to="/dashboard" replace />}
          />
          <Route
            path="/saved"
            element={
              <AppWorkspaceRoute>
                <SavedPage />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/app/saved"
            element={
              <AppWorkspaceRoute>
                <SavedPage />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/app/my-plan"
            element={
              <AppWorkspaceRoute>
                <MyPlanPage />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/app/my-plan/stage/:stage"
            element={
              <AppWorkspaceRoute>
                <MyPlanPage />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/app/my-plan/:id"
            element={
              <AppWorkspaceRoute>
                <MyPlanDetailPage />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/applications"
            element={
              <AppWorkspaceRoute>
                <ApplicationsPage />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/applied"
            element={<Navigate to="/applications" replace />}
          />
          <Route
            path="/app/applications"
            element={
              <AppWorkspaceRoute>
                <ApplicationsPage />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/app/applied"
            element={<Navigate to="/app/applications" replace />}
          />
          <Route
            path="/notifications"
            element={
              <AppWorkspaceRoute>
                <NotificationsPage />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/app/notifications"
            element={
              <AppWorkspaceRoute>
                <NotificationsPage />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/profile"
            element={
              <AppWorkspaceRoute>
                <ProfilePage />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/app/profile"
            element={
              <AppWorkspaceRoute>
                <ProfilePage />
              </AppWorkspaceRoute>
            }
          />
          {/* Fullscreen onboarding — deliberately outside AppWorkspaceShell so it
          covers the header and bottom nav. */}
          <Route
            path="/app/personalization"
            element={
              <ProtectedRoute>
                <PersonalizationScreen />
              </ProtectedRoute>
            }
          />
          <Route
            path="/whatsapp"
            element={<ProtectedRoute><MessagingSettingsPage channel="whatsapp" /></ProtectedRoute>}
          />
          <Route
            path="/telegram"
            element={<ProtectedRoute><MessagingSettingsPage channel="telegram" /></ProtectedRoute>}
          />
          <Route
            path="/settings"
            element={
              <AppWorkspaceRoute>
                <SettingsPage />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/app/settings"
            element={
              <AppWorkspaceRoute>
                <SettingsPage />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/deadlines"
            element={
              <AppWorkspaceRoute>
                <DeadlinesPage />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/app/deadlines"
            element={
              <AppWorkspaceRoute>
                <DeadlinesPage />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/premium"
            element={<Navigate to="/dashboard" replace />}
          />
          <Route
            path="/opportunity/:id"
            element={
              <OpportunityDetailFetcher
                onBack={() => navigate("/opportunities")}
              />
            }
          />
          <Route
            path="/app/opportunity/:id"
            element={
              <AppWorkspaceRoute>
                <OpportunityDetailFetcher
                  onBack={() => navigate("/app/opportunities")}
                  embedded
                />
              </AppWorkspaceRoute>
            }
          />
          <Route
            path="/share/opportunity/:id"
            element={<OpportunitySharePage />}
          />
          <Route
            path="/auth"
            element={
              new URLSearchParams(location.search).get("screen") === "full" ? (
                <AuthScreen onAuthSuccess={handleAuthSuccess} />
              ) : (
                <LandingPageV3 onGetStarted={handleGetStarted} />
              )
            }
          />
          <Route path="/auth/callback" element={<AuthCallback />} />
          <Route
            path="/login"
            element={<Navigate to="/auth?mode=sign-in" replace />}
          />
          <Route
            path="/signup"
            element={<Navigate to="/auth?signup=true" replace />}
          />
          <Route path="/admin/*" element={<AdminPortalGate />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
        {coachOpen ? <ProtectedRoute><CoachSheet returnTo={`${coachBackground.pathname}${coachBackground.search}${coachBackground.hash}`} /></ProtectedRoute> : null}
      </Suspense>
      <InstallAppPrompt />
      <CookieConsent />
    </>
  );
}

export { App as default };
