import type { ReactNode, TouchEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  Bell,
  MessageCircle,
  FileText,
  FolderOpen,
  Target,
  Wallet,
  Home,
  Compass,
  ArrowLeft,
  ArrowLeftRight,
  Bookmark,
  Calendar,
  ClipboardList,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  History,
  LogOut,
  Menu,
  Plus,
  Search,
  SlidersHorizontal,
  Send,
  Settings,
  Sparkles,
  UserCheck,
  X,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { LiquidGlass } from "@liquidglassjs/react";
import "@liquidglassjs/core/css";
import "./workspaceGlass.css";
import "./desktopWorkspace.css";
import { useAuth } from "../hooks/useAuth";
import { useNotifications } from "../hooks/useNotifications";
import { usePaywall } from "../hooks/usePaywall";
import { cn } from "../lib/cn";
import { ShortcutIllustration, type ShortcutKind } from "./dashboard/ShortcutIllustration";
import AiSparkGlyph from "./AiSparkGlyph";
import CommunityAnnouncement from "./CommunityAnnouncement";
import OfflineBanner from "./OfflineBanner";
import { WorkspaceNoticeProvider } from "./workspaceNoticeContext";
import {
  COACH_NEW_CONVERSATION_EVENT,
  COACH_OPEN_HISTORY_EVENT,
} from "../features/ai-coach/coachEvents";
import { CV_CREATE_EVENT } from "../features/cv/cvEvents";
import {
  mobileMoreWorkspaceNavItems,
  mobilePrimaryWorkspaceNavItems,
  personalWorkspaceNavItems,
  primaryWorkspaceNavItems,
  type WorkspaceNavIconKey,
  isWorkspaceTabActive,
  isMobilePrimaryWorkspaceRoute,
  getWorkspaceBackTarget,
} from "./workspaceNavigation";
import { OPEN_OPPORTUNITY_FILTERS_EVENT } from "./opportunitySearchEvents";

// Communities remain available in navigation, but the promotional announcement
// is temporarily hidden while that area is being prepared.
const SHOW_COMMUNITY_ANNOUNCEMENT = false;
const SWITCH_ACCOUNT_URL = "/auth?mode=sign-in&screen=full&switchAccount=1";

interface AppWorkspaceShellProps {
  children: ReactNode;
}

const workspaceNavIcons: Record<WorkspaceNavIconKey, LucideIcon> = {
  coach: MessageCircle,
  cv: FileText,
  documents: FolderOpen,
  alerts: Bell,
  goals: Target,
  copilot: Sparkles,
  wallet: Wallet,
  home: Home,
  opportunities: Compass,
  myPlan: ClipboardList,
  deadlines: Calendar,
  saved: Bookmark,
  applications: Send,
  profile: UserCheck,
  settings: Settings,
};

const moreShortcutPalette: Record<ShortcutKind, string> = {
  pursuing: "applications", discover: "saved", applied: "documents", outcome: "deadlines",
  goals: "documents", applications: "applications", deadlines: "deadlines",
  saved: "saved", cv: "saved", documents: "documents",
};

const planStageShortcuts = [
  { stage: "pursuing", label: "Pursuing" },
  { stage: "discover", label: "Shortlist" },
  { stage: "applied", label: "Applied" },
  { stage: "outcome", label: "Closed" },
] as const;

function isIllustratedShortcut(icon: WorkspaceNavIconKey): icon is Extract<WorkspaceNavIconKey, ShortcutKind> {
  return Object.prototype.hasOwnProperty.call(moreShortcutPalette, icon);
}

function MoreShortcutCard({ to, kind, label, active }: {
  to: string;
  kind: ShortcutKind;
  label: string;
  active?: boolean;
}) {
  return (
    <NavLink
      to={to}
      replace={false}
      state={{ workspaceBack: "previous-entry" }}
      aria-current={active ? "page" : undefined}
      className={cn("more-shortcut", `dashboard-shortcut--${moreShortcutPalette[kind]}`, active && "more-shortcut-active")}
    >
      <ShortcutIllustration kind={kind} className="more-shortcut-art" />
      <ChevronRight size={14} className="more-shortcut-arrow" aria-hidden="true" />
      <span>{label}</span>
    </NavLink>
  );
}

function getFirstName(name: string) {
  return name.trim().split(/\s+/)[0] || "";
}

function isRouteActive(pathname: string, to: string, exact?: boolean) {
  if (to === "/dashboard") {
    return pathname === "/dashboard" || pathname === "/app/home";
  }

  if (to === "/app/opportunities") {
    return (
      pathname === "/opportunities" ||
      pathname.startsWith("/app/opportunities") ||
      pathname.startsWith("/app/opportunity/")
    );
  }

  if (to === "/app/applications") {
    return (
      pathname === "/applications" ||
      pathname === "/applied" ||
      pathname.startsWith("/app/applications")
    );
  }

  if (to === "/app/deadlines") {
    return pathname === "/deadlines" || pathname.startsWith("/app/deadlines");
  }

  if (to === "/app/saved") {
    return pathname === "/saved" || pathname.startsWith("/app/saved");
  }

  if (to === "/app/profile") {
    return pathname === "/profile" || pathname.startsWith("/app/profile");
  }

  if (to === "/app/settings") {
    return pathname === "/settings" || pathname.startsWith("/app/settings");
  }

  return exact
    ? pathname === to
    : pathname === to || pathname.startsWith(`${to}/`);
}

function getWorkspaceTitleKey(pathname: string): string | null {
  if (pathname === "/dashboard" || pathname === "/app/home") return null;
  if (pathname.startsWith("/app/opportunity/"))
    return "navigation.opportunityDetail";
  if (pathname.startsWith("/app/opportunities"))
    return "navigation.opportunities";
  if (pathname.startsWith("/app/my-plan/stage/")) {
    const stage = pathname.split("/")[4];
    if (["pursuing", "discover", "applied", "outcome"].includes(stage)) {
      return `myPlan.stages.${stage}`;
    }
  }
  if (pathname.startsWith("/app/my-plan")) return "navigation.myPlan";
  if (pathname.startsWith("/app/copilot")) return "navigation.copilot";
  if (pathname.startsWith("/app/community")) return "navigation.community";
  if (pathname.startsWith("/app/deadlines") || pathname === "/deadlines")
    return "navigation.deadlines";
  if (pathname.startsWith("/app/saved-searches")) return "navigation.alerts";
  if (pathname.startsWith("/app/saved") || pathname === "/saved")
    return "navigation.saved";
  if (pathname.startsWith("/app/applications") || pathname === "/applications")
    return "navigation.applications";
  if (
    pathname.startsWith("/app/notifications") ||
    pathname === "/notifications"
  )
    return "navigation.notifications";
  if (pathname.startsWith("/app/profile") || pathname === "/profile")
    return "navigation.profile";
  if (pathname.startsWith("/app/settings") || pathname === "/settings")
    return "navigation.settings";
  const feature = [
    ...primaryWorkspaceNavItems,
    ...personalWorkspaceNavItems,
  ].find((item) => pathname === item.to || pathname.startsWith(`${item.to}/`));
  if (feature) return feature.label;
  return "common.appName";
}

export default function AppWorkspaceShell({
  children,
}: AppWorkspaceShellProps) {
  const { t } = useTranslation();
  const { user, signOut } = useAuth();
  const { unreadCount } = useNotifications();
  const { isPro, billingLoading } = usePaywall();
  // Only surface the upgrade CTA once we positively know the user isn't Pro,
  // so a paying subscriber never sees an "Upgrade" flash during the billing fetch.
  const showUpgradeCta = !isPro && !billingLoading;
  const location = useLocation();
  const { pathname } = location;
  const navigate = useNavigate();
  const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(
    null,
  );
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => {
    if (typeof window === "undefined") return true;
    return window.innerWidth >= 1280;
  });
  const isMobileMoreOpen = location.state?.mobileMoreOpen === true;
  const openMobileMore = () => {
    navigate({ pathname, search: location.search, hash: location.hash }, {
      state: { ...location.state, mobileMoreOpen: true },
    });
  };
  const [isOpportunitySearchOpen, setIsOpportunitySearchOpen] = useState(false);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const opportunitySearchInputRef = useRef<HTMLInputElement>(null);
  const [opportunitySearchDraft, setOpportunitySearchDraft] = useState("");
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const [accountAction, setAccountAction] = useState<"switch" | "logout" | null>(null);
  const [accountError, setAccountError] = useState<"switch" | "logout" | null>(null);
  const accountPanelId = useId();
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const moreDialogRef = useRef<HTMLDivElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountButtonRef = useRef<HTMLButtonElement>(null);
  const displayName = user?.name || "Edutu learner";
  const displayEmail = user?.email || "Welcome back";
  const greetingLabel = t("workspace.greeting", {
    name: getFirstName(displayName) || t("workspace.there"),
  });
  const initials =
    displayName
      .split(" ")
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "E";
  const workspaceTitleKey = getWorkspaceTitleKey(pathname);
  const workspaceTitle = workspaceTitleKey
    ? t(workspaceTitleKey)
    : greetingLabel;
  const isHomeRoute = pathname === "/dashboard" || pathname === "/app/home";
  const isOpportunityDetailRoute = pathname.startsWith("/app/opportunity/");
  const isCommunityRoute = pathname.startsWith("/app/community");
  const isProfileEditor = (pathname === "/app/profile" || pathname === "/profile") &&
    new URLSearchParams(location.search).get("edit") === "matches";
  const showMobileBottomNav = !isCommunityRoute && !isOpportunityDetailRoute && !isProfileEditor;
  const moreNavGroups = [
    {
      label: "Applications & saved",
      titleKey: "workspace.appsSaved",
      items: mobileMoreWorkspaceNavItems.filter((item) =>
        ["applications", "saved", "deadlines", "goals"].includes(item.icon),
      ),
    },
    {
      label: "Documents & tools",
      titleKey: "workspace.docsTools",
      items: mobileMoreWorkspaceNavItems.filter((item) =>
        ["cv", "documents"].includes(item.icon),
      ),
    },
    {
      label: "Account",
      titleKey: "settings.account",
      items: mobileMoreWorkspaceNavItems.filter((item) =>
        ["wallet", "settings"].includes(item.icon),
      ),
    },
  ];
  const isOpportunitiesRoute =
    pathname === "/opportunities" || pathname.startsWith("/app/opportunities");
  const isCoachRoute =
    pathname === "/app/coach" || pathname.startsWith("/app/coach/");
  const isMyPlanOverviewRoute = pathname === "/app/my-plan";
  const openOpportunitySearch = () => {
    // iOS requires input focus inside the tap gesture to open its keyboard.
    flushSync(() => {
      setOpportunitySearchDraft(new URLSearchParams(location.search).get("search") ?? "");
      setIsOpportunitySearchOpen(true);
    });
    opportunitySearchInputRef.current?.focus({ preventScroll: true });
  };
  const closeOpportunitySearch = () => {
    flushSync(() => setIsOpportunitySearchOpen(false));
    searchTriggerRef.current?.focus({ preventScroll: true });
  };
  const updateOpportunitySearch = (value: string) => {
    setOpportunitySearchDraft(value);
    const params = new URLSearchParams(location.search);
    const query = value.trim();
    if (query) params.set("search", query);
    else params.delete("search");
    const queryString = params.toString();
    navigate(
      { pathname: location.pathname, search: queryString ? `?${queryString}` : "" },
      { replace: true },
    );
  };
  useEffect(() => {
    if (!isOpportunitiesRoute) setIsOpportunitySearchOpen(false);
  }, [isOpportunitiesRoute]);

  const activatePageCreateAction = () => {
    document
      .querySelector<HTMLButtonElement>("[data-workspace-primary-action]")
      ?.click();
  };
  const contextualAction = (() => {
    if (isOpportunitiesRoute) {
      return {
        label: t("workspace.find", { defaultValue: "Search opportunities" }),
        Icon: Search,
        onClick: openOpportunitySearch,
      };
    }
    const createPages = [
      { path: "/app/documents", label: t("workspaceCopy.uploadDocument", { defaultValue: "Upload document" }) },
      { path: "/app/cv", label: t("workspaceCopy.newCV", { defaultValue: "New CV" }) },
      { path: "/app/goals", label: t("workspaceCopy.addGoal", { defaultValue: "Add goal" }) },
      { path: "/app/saved-searches", label: t("workspaceCopy.newAlert", { defaultValue: "New alert" }) },
    ];
    const createPage = createPages.find(
      ({ path }) => pathname === path || pathname.startsWith(`${path}/`),
    );
    if (createPage) {
      return {
        label: createPage.label,
        Icon: Plus,
        onClick:
          createPage.path === "/app/cv"
            ? () => window.dispatchEvent(new Event(CV_CREATE_EVENT))
            : activatePageCreateAction,
      };
    }
    if (isCoachRoute) {
      return {
        label: t("coachPage.untitled", { defaultValue: "New conversation" }),
        Icon: Plus,
        onClick: () => window.dispatchEvent(new Event(COACH_NEW_CONVERSATION_EVENT)),
      };
    }
    if (isMyPlanOverviewRoute) {
      return {
        label: t("myPlan.exploreOpportunities"),
        Icon: Plus,
        onClick: () => navigate("/app/opportunities"),
      };
    }
    return null;
  })();

  useEffect(() => {
    if (!isAccountMenuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) {
        setIsAccountMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setIsAccountMenuOpen(false);
      accountButtonRef.current?.focus();
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isAccountMenuOpen]);

  useEffect(() => {
    if (!isMobileMoreOpen) return;
    const trigger = moreButtonRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const dialog = moreDialogRef.current;
    dialog?.querySelector<HTMLButtonElement>("button")?.focus();
    const keys = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        navigate(-1);
      }
      if (event.key !== "Tab" || !dialog) return;
      const items = [
        ...dialog.querySelectorAll<HTMLElement>(
          "a[href], button:not([disabled])",
        ),
      ];
      const first = items[0],
        last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      }
      if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    // The mobile-only dialog must release its scroll lock and focus trap
    // if the viewport switches to the desktop sidebar while it is open.
    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeOnDesktop = () => { if (desktop.matches) navigate(-1); };
    closeOnDesktop();
    desktop.addEventListener("change", closeOnDesktop);
    document.addEventListener("keydown", keys);
    return () => {
      document.body.style.overflow = previousOverflow;
      desktop.removeEventListener("change", closeOnDesktop);
      document.removeEventListener("keydown", keys);
      trigger?.focus();
    };
  }, [isMobileMoreOpen, navigate]);

  const goBack = () => {
    if (isMobilePrimaryWorkspaceRoute(pathname)) return;
    if (isProfileEditor) {
      if (location.state?.profileEditorFromOverview) {
        navigate(-1);
      } else {
        const params = new URLSearchParams(location.search);
        params.delete("edit");
        navigate({ pathname, search: params.toString(), hash: location.hash }, { replace: true, state: location.state });
      }
      return;
    }
    const origin = location.state?.workspaceBack;
    if (origin === "previous-entry") {
      navigate(-1);
      return;
    }
    const target = getWorkspaceBackTarget(pathname, location.state);
    navigate(target ?? "/dashboard", {
      replace: true,
      state: target && origin && typeof origin === "object" ? origin.state : undefined,
    });
  };

  const handleAccountExit = async (action: "switch" | "logout") => {
    if (accountAction) return;
    setAccountAction(action);
    setAccountError(null);
    try {
      if (action === "switch") {
        await signOut(SWITCH_ACCOUNT_URL);
      } else {
        await signOut();
        setIsAccountMenuOpen(false);
        navigate("/");
      }
    } catch {
      setAccountError(action);
    } finally {
      setAccountAction(null);
    }
  };

  const accountAvatar = (
    <span aria-hidden="true" className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-brand text-sm font-semibold text-white">
      {initials}
      {user?.avatarUrl ? (
        <img
          src={user.avatarUrl}
          alt=""
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover"
          onError={(event) => { event.currentTarget.style.display = "none"; }}
        />
      ) : null}
    </span>
  );

  const renderSwitchAccountButton = (compact: boolean) => (
    <button
      type="button"
      onClick={() => void handleAccountExit("switch")}
      disabled={accountAction !== null}
      className={cn(
        "flex min-h-12 w-full items-center rounded-xl text-start text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-60",
        compact ? "gap-2.5 px-2 hover:bg-surface-elevated" : "gap-3 bg-brand/10 px-3 py-2.5 hover:bg-brand/20",
      )}
    >
      <ArrowLeftRight size={18} className="shrink-0 text-brand" aria-hidden="true" />
      <span className={compact ? "min-w-0" : "min-w-0 flex-1"}>
        <span className="block text-sm font-semibold">
          {accountAction === "switch" ? t("navigation.switchingAccount") : t("navigation.switchAccount")}
        </span>
        {!compact && (
          <span className="mt-0.5 block text-xs leading-4 text-text-secondary">
            {t("navigation.switchAccountDescription")}
          </span>
        )}
      </span>
      {compact && <ChevronRight size={16} className="ms-auto text-text-muted" aria-hidden="true" />}
    </button>
  );

  const accountErrorMessage = accountError ? (
    <p role="alert" className="px-3 py-2 text-xs font-medium text-danger">
      {t(accountError === "switch" ? "navigation.switchAccountError" : "navigation.logOutError")}
    </p>
  ) : null;

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0];
    if (!touch || isMobileMoreOpen || touch.clientX > 32) {
      swipeStartRef.current = null;
      return;
    }

    swipeStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      time: Date.now(),
    };
  };

  const handleTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    const touch = event.changedTouches[0];
    swipeStartRef.current = null;

    if (!start || !touch) {
      return;
    }

    const deltaX = touch.clientX - start.x;
    const deltaY = Math.abs(touch.clientY - start.y);
    const elapsed = Date.now() - start.time;

    if (deltaX >= 86 && deltaY <= 64 && elapsed <= 900) {
      goBack();
    }
  };

  const linkClassName = (active: boolean) =>
    cn(
      "flex h-10 w-full items-center rounded-xl text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 active:scale-[0.98]",
      isSidebarOpen ? "justify-start gap-3 px-3" : "justify-center px-0",
      active
        ? "bg-brand-500/10 text-brand-700"
        : "text-text-secondary hover:bg-surface-elevated hover:text-text-primary",
    );

  return (
    <WorkspaceNoticeProvider
      initialBlockingNoticePending={isHomeRoute && Boolean(user?.id)}
    >
      <div
        className={cn("learner-workspace min-h-[100dvh] bg-surface-body text-text-primary")}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        {!isCommunityRoute ? (
          <aside
            aria-hidden={isMobileMoreOpen}
            className={cn(
              "fixed inset-y-0 left-0 z-50 hidden border-r transition-[width] duration-300 lg:block",
              isSidebarOpen ? "w-[272px]" : "w-[76px]",
              "border-subtle bg-surface-layer",
            )}
            aria-label="Workspace navigation"
            data-expanded={isSidebarOpen}
            data-learner-sidebar
          >
            <div
              className={cn(
                "learner-sidebar-inner flex h-full flex-col overflow-y-auto overflow-x-hidden py-4",
                isSidebarOpen ? "px-4" : "px-2",
              )}
            >
              <div
                className={cn(
                  "learner-sidebar-brand mb-4 flex items-center border-b border-subtle pb-4",
                  isSidebarOpen ? "justify-between gap-3" : "justify-center",
                )}
              >
                <NavLink
                  to="/dashboard"
                  className={cn(
                    "flex min-w-0 items-center gap-3 rounded-xl transition",
                    isSidebarOpen ? "px-1" : "justify-center",
                  )}
                  aria-label="Edutu dashboard"
                >
                  <img
                    src="/edutu-logo-mark-small.webp"
                    alt=""
                    className="h-10 w-10 shrink-0 object-contain"
                  />
                  {isSidebarOpen ? (
                    <span className="min-w-0 text-base font-semibold tracking-tight">
                      Edutu
                    </span>
                  ) : null}
                </NavLink>
                {isSidebarOpen ? (
                  <button
                    type="button"
                    onClick={() => setIsSidebarOpen(false)}
                    className={cn(
                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition hover:bg-surface-elevated",
                    )}
                    aria-label="Collapse sidebar"
                  >
                    <ChevronLeft size={17} />
                  </button>
                ) : null}
              </div>

              {!isSidebarOpen ? (
                <button
                  type="button"
                  onClick={() => setIsSidebarOpen(true)}
                  className={cn(
                    "mb-3 flex h-10 w-full items-center justify-center rounded-xl text-text-secondary transition hover:bg-surface-elevated",
                  )}
                  aria-label="Open sidebar"
                >
                  <Menu size={18} />
                </button>
              ) : null}

              <nav className="space-y-1" aria-label="Primary workspace pages">
                {primaryWorkspaceNavItems.map((item) => {
                  const Icon = workspaceNavIcons[item.icon];
                  const active = isWorkspaceTabActive(pathname, item);
                  const itemLabel = t(item.label);
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      state={item.to === "/app/coach" ? { coachBackground: location } : undefined}
                      aria-label={itemLabel}
                      title={!isSidebarOpen ? itemLabel : undefined}
                      className={linkClassName(active)}
                      aria-current={
                        active
                          ? pathname === item.to
                            ? "page"
                            : "location"
                          : undefined
                      }
                    >
                      <Icon size={18} className="shrink-0" />
                      {isSidebarOpen ? (
                        <span className="truncate">{itemLabel}</span>
                      ) : null}
                    </Link>
                  );
                })}
              </nav>

              <div className={cn("my-4 h-px bg-surface-elevated")} />

              <div>
                {isSidebarOpen ? (
                  <p
                    className={cn(
                      "px-3 pb-2 text-xs font-semibold text-text-muted",
                    )}
                  >
                    {t("planWorkspace.label")}
                  </p>
                ) : null}
                <nav
                  className="space-y-1"
                  aria-label="Personal workspace pages"
                >
                  {personalWorkspaceNavItems
                    .filter(
                      (item) =>
                        item.to !== "/app/profile" &&
                        item.to !== "/app/settings",
                    )
                    .map((item) => {
                      const Icon = workspaceNavIcons[item.icon];
                      const active = isRouteActive(pathname, item.to);
                      return (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          state={item.to === "/app/coach" ? { coachBackground: location } : undefined}
                          title={!isSidebarOpen ? t(item.label) : undefined}
                          className={cn(
                            "flex h-10 w-full items-center rounded-xl text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 active:scale-[0.98]",
                            isSidebarOpen
                              ? "justify-start gap-3 px-3"
                              : "justify-center px-0",
                            active
                              ? "bg-brand-500/10 text-brand-700"
                              : "text-text-secondary hover:bg-surface-elevated hover:text-text-primary",
                          )}
                          aria-current={active ? "page" : undefined}
                          aria-label={t(item.label)}
                        >
                          <Icon size={17} className="shrink-0 text-brand-500" />
                          {isSidebarOpen ? (
                            <span className="truncate">{t(item.label)}</span>
                          ) : null}
                        </NavLink>
                      );
                    })}
                </nav>
              </div>

              <div className={cn("learner-sidebar-footer mt-auto border-t border-subtle pt-4")}>
                {showUpgradeCta ? (
                  isSidebarOpen ? (
                    <NavLink
                      to="/upgrade"
                      className="mb-2 flex h-10 w-full items-center gap-3 rounded-xl bg-brand-500/10 px-3 text-sm font-semibold text-brand-700 transition-colors hover:bg-brand-500/20"
                    >
                      <Sparkles size={17} className="shrink-0" />
                      <span className="truncate">
                        {t("navigation.upgradeToPro")}
                      </span>
                    </NavLink>
                  ) : (
                    <NavLink
                      to="/upgrade"
                      title={t("navigation.upgradeToPro")}
                      aria-label={t("navigation.upgradeToPro")}
                      className="mb-2 flex h-10 w-full items-center justify-center rounded-xl bg-brand-500/10 text-brand-700 transition-colors hover:bg-brand-500/20"
                    >
                      <Sparkles size={17} className="shrink-0" />
                    </NavLink>
                  )
                ) : null}
                <div ref={accountMenuRef} className="relative space-y-1.5">
                  <NavLink
                    to="/app/notifications"
                    state={{ workspaceBack: { pathname, search: location.search, hash: location.hash, state: location.state } }}
                    aria-label={
                      unreadCount > 0
                        ? `Notifications, ${unreadCount} unread`
                        : "Notifications"
                    }
                    className={({ isActive }) =>
                      cn(
                        "relative flex h-10 w-full items-center rounded-xl text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500",
                        isSidebarOpen ? "gap-3 px-3" : "justify-center",
                        isActive
                          ? "bg-brand-500/10 text-brand-700"
                          : "text-text-secondary hover:bg-surface-elevated hover:text-text-primary",
                      )
                    }
                  >
                    <Bell size={17} className="shrink-0" />
                    {isSidebarOpen ? <span>Notifications</span> : null}
                    {unreadCount > 0 ? (
                      <span
                        className="absolute right-2 top-1 flex min-w-[16px] items-center justify-center rounded-full border-2 border-surface-layer bg-danger px-1 text-2xs font-semibold leading-none text-white"
                        aria-hidden="true"
                      >
                        {unreadCount > 99 ? "99+" : unreadCount}
                      </span>
                    ) : null}
                  </NavLink>

                  <button
                    ref={accountButtonRef}
                    type="button"
                    onClick={() => {
                      if (!isSidebarOpen) setIsSidebarOpen(true);
                      setIsAccountMenuOpen((open) => !open);
                    }}
                    aria-label={t("navigation.accountOptionsFor", { name: displayName })}
                    aria-controls={isAccountMenuOpen ? accountPanelId : undefined}
                    aria-expanded={isAccountMenuOpen}
                    className={cn(
                      "flex h-12 w-full items-center rounded-xl text-start transition hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500",
                      isAccountMenuOpen && "bg-surface-elevated",
                      isSidebarOpen ? "gap-3 px-1.5" : "justify-center",
                    )}
                  >
                    {accountAvatar}
                    {isSidebarOpen ? (
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 truncate text-sm font-semibold">
                          <span className="truncate">{displayName}</span>
                          {isPro ? (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-brand-500/15 px-1.5 py-0.5 text-2xs font-semibold uppercase leading-none tracking-wide text-brand-700">
                              <Sparkles size={9} aria-hidden="true" />
                              Pro
                            </span>
                          ) : null}
                        </span>
                        <span className="block truncate text-xs leading-5 text-text-muted">
                          {displayEmail}
                        </span>
                      </span>
                    ) : null}
                    {isSidebarOpen ? (
                      <ChevronUp
                        size={16}
                        className={cn(
                          "shrink-0 text-text-muted transition-transform",
                          isAccountMenuOpen ? "rotate-180" : "",
                        )}
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                  {isAccountMenuOpen ? (
                    <div
                      id={accountPanelId}
                      role="region"
                      aria-label={t("navigation.accountOptions")}
                      className="absolute inset-x-0 bottom-14 z-10 max-h-[min(22rem,65dvh)] overflow-y-auto rounded-2xl border border-subtle bg-surface-layer p-2 shadow-elevated"
                    >
                      <NavLink
                        to="/app/profile"
                        onClick={() => setIsAccountMenuOpen(false)}
                        className="flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-semibold text-text-secondary transition hover:bg-surface-elevated hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                        aria-current={
                          isRouteActive(pathname, "/app/profile")
                            ? "page"
                            : undefined
                        }
                      >
                        <UserCheck size={17} className="text-brand-500" />
                        {t("navigation.profile")}
                      </NavLink>
                      <NavLink
                        to="/app/settings"
                        onClick={() => setIsAccountMenuOpen(false)}
                        className="flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-semibold text-text-secondary transition hover:bg-surface-elevated hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                        aria-current={
                          isRouteActive(pathname, "/app/settings")
                            ? "page"
                            : undefined
                        }
                      >
                        <Settings size={17} className="text-brand-500" />
                        {t("navigation.settings")}
                      </NavLink>
                      <div className="my-1.5 border-t border-subtle pt-1.5">
                        {renderSwitchAccountButton(false)}
                        {accountError === "switch" ? accountErrorMessage : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleAccountExit("logout")}
                        disabled={accountAction !== null}
                        className="flex h-10 w-full items-center gap-3 rounded-lg px-3 text-sm font-semibold text-danger transition hover:bg-danger/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <LogOut size={17} />
                        {accountAction === "logout"
                          ? t("navigation.signingOut")
                          : t("navigation.logOut")}
                      </button>
                      {accountError === "logout" ? accountErrorMessage : null}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </aside>
        ) : null}

        <div
          aria-hidden={isMobileMoreOpen}
          className={cn(
            "workspace-page-frame min-w-0 transition-[padding] duration-300 lg:pb-0 lg:pt-0",
            isCommunityRoute
              ? "pb-0 pt-0 lg:pl-0"
              : "pt-[calc(4rem+env(safe-area-inset-top))]",
            !isCommunityRoute && isOpportunityDetailRoute
              ? "pb-[calc(6.75rem+env(safe-area-inset-bottom))]"
              : showMobileBottomNav
                ? "pb-[calc(5rem+env(safe-area-inset-bottom))]"
                : !isCommunityRoute
                  ? "pb-4"
                : null,
            !isCommunityRoute &&
              (isSidebarOpen ? "lg:pl-[272px]" : "lg:pl-[76px]"),
          )}
        >
          {!isCommunityRoute ? (
            <header
              className={cn(
                "fixed inset-x-0 top-0 z-50 border-b border-subtle bg-surface-layer/90 px-4 pt-[env(safe-area-inset-top)] backdrop-blur-xl lg:hidden",
              )}
            >
              <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  {!isMobilePrimaryWorkspaceRoute(pathname) ? (
                    <button
                      type="button"
                      onClick={goBack}
                      className={cn(
                        "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-text-secondary transition hover:bg-surface-elevated",
                      )}
                      aria-label={t("common.back", { defaultValue: "Go back" })}
                    >
                      <ChevronLeft size={22} />
                    </button>
                  ) : null}
                  {isHomeRoute || isOpportunitiesRoute ? (
                    <img
                      src="/edutu-logo-mark-small.webp"
                      alt=""
                      aria-hidden="true"
                      className="h-8 w-8 shrink-0 object-contain"
                    />
                  ) : null}
                  <h1 className="m-0 min-w-0 truncate text-xl font-semibold leading-6 tracking-tight text-text-primary">
                    {workspaceTitle}
                  </h1>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {isCoachRoute ? (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          window.dispatchEvent(
                            new Event(COACH_NEW_CONVERSATION_EVENT),
                          )
                        }
                        aria-label={t("coachPage.untitled", {
                          defaultValue: "New conversation",
                        })}
                        title={t("coachPage.untitled", {
                          defaultValue: "New conversation",
                        })}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-text-secondary transition hover:bg-surface-elevated hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50"
                      >
                        <Plus size={21} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          window.dispatchEvent(
                            new Event(COACH_OPEN_HISTORY_EVENT),
                          )
                        }
                        aria-label={t("coachPage.history", {
                          defaultValue: "Conversation history",
                        })}
                        title={t("coachPage.history", {
                          defaultValue: "History",
                        })}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-text-secondary transition hover:bg-surface-elevated hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50"
                      >
                        <History size={20} aria-hidden="true" />
                      </button>
                    </>
                  ) : (
                    <>
                      <NavLink
                        to="/app/notifications"
                        state={{ workspaceBack: { pathname, search: location.search, hash: location.hash, state: location.state } }}
                        aria-label={
                          unreadCount > 0
                            ? `Notifications, ${unreadCount} unread`
                            : "Notifications"
                        }
                        className={({ isActive }) =>
                          cn(
                            "relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50",
                            isActive
                              ? "bg-brand/10 text-brand"
                              : "text-text-secondary hover:bg-surface-elevated hover:text-text-primary",
                          )
                        }
                      >
                        <Bell size={20} />
                        {unreadCount > 0 ? (
                          <span
                            className="absolute -right-0.5 -top-0.5 flex min-w-[18px] items-center justify-center rounded-full border-2 border-surface-layer bg-danger px-1 text-2xs font-semibold leading-none text-white"
                            aria-hidden="true"
                          >
                            {unreadCount > 99 ? "99+" : unreadCount}
                          </span>
                        ) : null}
                      </NavLink>
                      {!showMobileBottomNav && !isProfileEditor ? (
                        <button
                          ref={moreButtonRef}
                          type="button"
                          onClick={openMobileMore}
                          aria-label="Open more workspace pages"
                          aria-expanded={isMobileMoreOpen}
                          aria-haspopup="dialog"
                          className="flex h-11 w-11 items-center justify-center rounded-xl text-text-secondary transition hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                        >
                          <Menu size={22} aria-hidden="true" />
                        </button>
                      ) : null}
                    </>
                  )}
                </div>
              </div>
            </header>
          ) : null}
          <OfflineBanner />

          <div className="min-w-0">{children}</div>
        </div>

        {isMobileMoreOpen ? (
          <div
            ref={moreDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-workspace-menu-title"
            className="fixed inset-0 z-[70] flex flex-col overflow-y-auto bg-surface-body text-text-primary lg:hidden"
          >
            <div
              className={cn(
                "sticky top-0 z-10 border-b border-subtle bg-surface-layer/90 px-4 pt-[env(safe-area-inset-top)] backdrop-blur-xl",
              )}
            >
              <div className="flex min-h-16 items-center gap-2.5 sm:gap-3">
                <button
                  type="button"
                  className="flex h-11 w-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl text-text-secondary transition hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50"
                  onClick={() => navigate(-1)}
                  aria-label="Close menu"
                >
                  <ArrowLeft size={21} strokeWidth={1.8} />
                </button>
                <div className="min-w-0 flex-1">
                  <h2 id="mobile-workspace-menu-title" className="truncate text-lg font-semibold tracking-tight">
                    {t("navigation.more", { defaultValue: "More" })}
                  </h2>
                </div>
              </div>
            </div>

            <div className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-5">
              <NavLink
                to="/app/profile"
                replace={false}
                state={{ workspaceBack: "previous-entry" }}
                className="group flex min-h-[76px] items-center gap-3 rounded-[18px] border border-brand/15 bg-brand/5 p-3.5 transition hover:bg-brand/10 active:scale-[0.99]"
                aria-current={isRouteActive(pathname, "/app/profile") ? "page" : undefined}
              >
                {accountAvatar}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-text-primary">
                    {displayName}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-text-muted">
                    {displayEmail}
                  </span>
                </span>
                <ChevronRight size={18} className="shrink-0 text-brand" />
              </NavLink>

              <section aria-labelledby="more-plan-heading">
                <h3 id="more-plan-heading" className="mb-3 text-sm font-semibold text-text-primary">{t("navigation.myPlan")}</h3>
                <div className="grid grid-cols-2 gap-2">
                  {planStageShortcuts.map(({ stage, label }) => (
                    <MoreShortcutCard
                      key={stage}
                      to={`/app/my-plan/stage/${stage}`}
                      kind={stage}
                      label={t(`myPlan.stages.${stage}`, { defaultValue: label })}
                    />
                  ))}
                </div>
              </section>

              {moreNavGroups.map((group) => {
                const isAccountGroup = group.label === "Account";
                return (
                  <section key={group.label} aria-labelledby={`more-${group.label.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`}>
                    <h3 id={`more-${group.label.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`} className="mb-3 px-0.5 text-sm font-semibold text-text-primary">
                      {t(group.titleKey)}
                    </h3>
                    <div className={isAccountGroup ? "flex flex-col" : "grid grid-cols-2 gap-2"}>
                      {group.items.map((item) => {
                        const active = isRouteActive(pathname, item.to, item.exact);
                        if (isIllustratedShortcut(item.icon)) {
                          return (
                            <MoreShortcutCard
                              key={item.to}
                              to={item.to}
                              kind={item.icon}
                              active={active}
                              label={item.icon === "documents"
                                ? t("navigation.documentShort", { defaultValue: "Document" })
                                : t(item.label)}
                            />
                          );
                        }

                        const Icon = workspaceNavIcons[item.icon];
                        return (
                          <NavLink
                            key={item.to}
                            to={item.to}
                            replace={false}
                            state={{ workspaceBack: "previous-entry" }}
                            className={cn(
                              "flex min-h-14 items-center gap-3 border-b border-subtle px-2 py-3 text-sm font-semibold text-text-primary transition last:border-b-0 hover:text-brand",
                              active && "text-brand",
                            )}
                            aria-current={active ? "page" : undefined}
                          >
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center text-text-secondary">
                              <Icon size={18} aria-hidden="true" />
                            </span>
                            <span className="min-w-0 flex-1">{t(item.label)}</span>
                            <ChevronRight size={15} className="shrink-0 text-text-muted" aria-hidden="true" />
                          </NavLink>
                        );
                      })}
                    </div>
                  </section>
                );
              })}

              <div className="border-t border-subtle pt-4">
                {renderSwitchAccountButton(true)}
                {accountError === "switch" ? accountErrorMessage : null}
                <button
                  type="button"
                  onClick={() => void handleAccountExit("logout")}
                  disabled={accountAction !== null}
                  className="flex min-h-12 w-full items-center justify-between rounded-xl px-2 text-sm font-semibold text-danger transition hover:bg-danger/5 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span className="flex items-center gap-2.5">
                    <LogOut size={18} />
                    {accountAction === "logout"
                      ? t("navigation.signingOut")
                      : t("navigation.logOut")}
                  </span>
                  <ChevronRight size={16} className="text-danger/60" />
                </button>
                {accountError === "logout" ? accountErrorMessage : null}
              </div>
            </div>
          </div>
        ) : null}

        {showMobileBottomNav && !isOpportunityDetailRoute ? (
          // The More sheet owns focus while open.
          <div
            data-keyboard-hide={!isOpportunitySearchOpen ? "" : undefined}
            data-keyboard-avoid={isOpportunitySearchOpen ? "" : undefined}
            className={cn("workspace-mobile-dock pointer-events-none fixed inset-x-0 bottom-0 z-50 px-3 pb-[max(env(safe-area-inset-bottom),0.5rem)] lg:hidden", isOpportunitySearchOpen && "workspace-search-dock")}
          >
            <nav
              className={cn(
                cn("pointer-events-auto mx-auto flex max-w-md items-center gap-2", isOpportunitySearchOpen && "justify-end"),
              )}
              aria-hidden={isMobileMoreOpen}
              aria-label="Mobile app navigation"
            >
              {!isOpportunitySearchOpen ? <LiquidGlass className="workspace-nav-glass min-w-0 flex-1" radius={36} strength={18} blur={10} tint={20} chroma={0.15} mode="frost">
              <div className="ps-glass__content grid min-w-0 grid-cols-3 p-1.5">
                {mobilePrimaryWorkspaceNavItems
                  .filter((item) => item.icon !== "coach")
                  .map((item) => {
                  const Icon = workspaceNavIcons[item.icon];
                  const active = isWorkspaceTabActive(pathname, item);
                  const itemLabel = t(item.label);
                  const mobileLabel = t(item.mobileLabel ?? item.label);
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      aria-label={itemLabel}
                      className={cn(
                        "relative flex h-[3.25rem] min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-1 text-[11px] leading-none font-semibold tracking-tight transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 active:scale-[0.97]",
                        active
                          ? "bg-brand/10 text-brand-700 dark:bg-brand/20 dark:text-brand-500"
                          : "text-text-secondary hover:bg-surface-elevated hover:text-text-primary",
                      )}
                      aria-current={
                        active
                          ? pathname === item.to
                            ? "page"
                            : "location"
                          : undefined
                      }
                    >
                      <span
                        className={cn(
                          "flex h-6 w-8 items-center justify-center rounded-full",
                        )}
                        aria-hidden="true"
                      >
                        <Icon size={22} strokeWidth={active ? 2.3 : 1.8} />
                      </span>
                      <span className="max-w-full truncate">{mobileLabel}</span>
                    </Link>
                  );
                  })}
                <button
                  ref={moreButtonRef}
                  type="button"
                  onClick={openMobileMore}
                  aria-label={t("navigation.more", { defaultValue: "More" })}
                  aria-expanded={isMobileMoreOpen}
                  aria-haspopup="dialog"
                  className={cn(
                    "relative flex h-[3.25rem] min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-1 text-[11px] font-semibold leading-none tracking-tight transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 active:scale-[0.97]",
                    isMobileMoreOpen || !isMobilePrimaryWorkspaceRoute(pathname)
                      ? "bg-brand/10 text-brand-700 dark:bg-brand/20 dark:text-brand-500"
                      : "text-text-secondary hover:bg-surface-elevated hover:text-text-primary",
                  )}
                >
                  <span className="flex h-6 w-8 items-center justify-center rounded-full" aria-hidden="true">
                    <Menu size={22} strokeWidth={isMobileMoreOpen || !isMobilePrimaryWorkspaceRoute(pathname) ? 2.3 : 1.8} />
                  </span>
                  <span className="max-w-full truncate">{t("navigation.more", { defaultValue: "More" })}</span>
                </button>
              </div>
              </LiquidGlass> : null}
              {isOpportunitySearchOpen ? (
                <form
                  role="search"
                  onSubmit={(event) => event.preventDefault()}
                  className="workspace-search-form flex h-[52px] min-w-0 flex-1 items-center gap-1 ps-4 pe-1"
                >
                  <Search size={19} strokeWidth={2} className="me-1 shrink-0 text-text-muted" aria-hidden="true" />
                  <label className="sr-only" htmlFor="glass-opportunity-search">{t("workspace.find", { defaultValue: "Search opportunities" })}</label>
                  <input
                    ref={opportunitySearchInputRef}
                    id="glass-opportunity-search"
                    type="search"
                    enterKeyHint="search"
                    autoCapitalize="none"
                    value={opportunitySearchDraft}
                    onChange={(event) => updateOpportunitySearch(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.preventDefault();
                        closeOpportunitySearch();
                      }
                    }}
                    placeholder={t("common.search")}
                    className="workspace-search-input min-w-0 flex-1 appearance-none rounded-full border-0 bg-transparent text-[17px] text-text-primary shadow-none outline-none ring-0 placeholder:text-text-muted focus:border-0 focus:outline-none focus:ring-0 [color-scheme:light] dark:[color-scheme:dark] [&::-webkit-search-cancel-button]:hidden"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      opportunitySearchInputRef.current?.blur();
                      window.dispatchEvent(new Event(OPEN_OPPORTUNITY_FILTERS_EVENT));
                    }}
                    aria-label="Filter opportunities"
                    className="workspace-search-filter relative grid h-11 w-11 shrink-0 place-items-center rounded-full text-text-secondary transition hover:bg-surface-elevated hover:text-text-primary active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
                  >
                    <SlidersHorizontal size={20} strokeWidth={1.8} aria-hidden="true" />
                  </button>
                </form>
              ) : (
                <LiquidGlass
                  className="workspace-nav-glass workspace-nav-glass--action workspace-nav-glass--action-circle h-[60px] w-[60px] shrink-0 overflow-hidden"
                  radius={30} strength={18} blur={10} tint={12} chroma={0.15} mode="frost"
                >
                  <div className="ps-glass__content h-full">
                    {contextualAction ? (
                      <button
                        ref={isOpportunitiesRoute ? searchTriggerRef : undefined}
                        type="button"
                        onClick={contextualAction.onClick}
                        aria-label={contextualAction.label}
                        title={contextualAction.label}
                        className="flex h-[60px] w-[60px] items-center justify-center rounded-full text-white transition hover:bg-white/10 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
                      >
                        <contextualAction.Icon size={28} strokeWidth={2.2} aria-hidden="true" />
                      </button>
                    ) : mobilePrimaryWorkspaceNavItems
                      .filter((item) => item.icon === "coach")
                      .map((item) => {
                        const active = isWorkspaceTabActive(pathname, item);
                        return (
                          <Link
                            key={item.to}
                            to={item.to}
                            aria-label={t(item.label)}
                            title={t(item.label)}
                            state={{ coachBackground: location }}
                            aria-current={active ? (pathname === item.to ? "page" : "location") : undefined}
                            className={cn(
                              "flex h-[60px] w-[60px] items-center justify-center rounded-full text-white transition hover:bg-white/10 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white",
                              active && "bg-white/10",
                            )}
                          >
                            <AiSparkGlyph size={28} color="#FFFFFF" filled />
                          </Link>
                        );
                      })}
                  </div>
                </LiquidGlass>
              )}
              {isOpportunitySearchOpen ? (
                <button
                  type="button"
                  onClick={closeOpportunitySearch}
                  aria-label={t("common.close", { defaultValue: "Close search" })}
                  className="workspace-search-dismiss grid h-[52px] w-[52px] shrink-0 place-items-center rounded-full text-text-primary transition active:scale-95"
                >
                  <X size={25} strokeWidth={1.8} aria-hidden="true" />
                </button>
              ) : null}
            </nav>
          </div>
        ) : null}

        {!isCommunityRoute && SHOW_COMMUNITY_ANNOUNCEMENT ? (
          <CommunityAnnouncement />
        ) : null}
      </div>
    </WorkspaceNoticeProvider>
  );
}
