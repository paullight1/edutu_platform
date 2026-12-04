import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useAuth as useClerkAuth, useUser } from "@clerk/clerk-react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  Bookmark,
  CheckCircle2,
  ChevronRight,
  Loader2,
  LogOut,
  PencilLine,
  RefreshCw,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { useAuth as useAppAuth } from "../hooks/useAuth";
import {
  withProductSession,
  isInvalidOrExpiredTokenError,
} from "../lib/clerkToken";
import { isProductApiUnavailableError } from "../services/productApi";
import { syncOpportunityPreferences } from "../services/opportunityPreferences";
import { COUNTRIES } from "../data/countries";
import MultiSelectDropdown from "./ui/MultiSelectDropdown";
import PullToRefresh from "./ui/PullToRefresh";
import ProfileQuickStats from "./ProfileQuickStats";
import { clearRecommendationCache } from "../hooks/usePersonalizedOpportunities";
import { useProfileStats } from "../hooks/useProfileStats";
import Input from "./ui/Input";
import Label from "./ui/Label";
import Textarea from "./ui/Textarea";
import {
  fetchBackendProfile,
  updateBackendProfile,
  type BackendProfile,
  type ProfileUpdateInput,
} from "../services/profile";
import { ProfileEditorSections } from "./profile/ProfileEditorSections";
import "./profile/profileEditor.css";
import { ProfileDetailsSummary } from "./profile/ProfileDetailsSummary";
import { ProfileCompleteness } from "./profile/ProfileCompleteness";

function displayName(profile: BackendProfile | null, fallback?: string | null) {
  return (
    profile?.fullName ||
    profile?.full_name ||
    profile?.name ||
    fallback ||
    "Edutu learner"
  );
}

function formatDate(value?: string | null) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not recorded";
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatTimeAgo(value: string) {
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return "";
  const mins = Math.floor((Date.now() - timestamp) / (1000 * 60));
  if (mins < 60) return `${Math.max(mins, 0)}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(value).toLocaleDateString();
}

function parseSkills(value: string) {
  return value
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .filter(
      (item, index, all) =>
        all.findIndex(
          (candidate) => candidate.toLowerCase() === item.toLowerCase(),
        ) === index,
    );
}

function formatDateInput(value?: string | null) {
  if (!value) return "";
  return value.slice(0, 10);
}

function parseOptionalNumber(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function calculateAge(dateOfBirth: string) {
  if (!dateOfBirth) return null;
  const birthDate = new Date(`${dateOfBirth}T00:00:00.000Z`);
  if (Number.isNaN(birthDate.getTime())) return null;

  const today = new Date();
  let age = today.getUTCFullYear() - birthDate.getUTCFullYear();
  const monthDelta = today.getUTCMonth() - birthDate.getUTCMonth();
  if (
    monthDelta < 0 ||
    (monthDelta === 0 && today.getUTCDate() < birthDate.getUTCDate())
  ) {
    age -= 1;
  }

  return age >= 0 ? age : null;
}

/**
 * Map raw transport errors to copy a member can act on. The raw messages
 * ("Invalid or expired token", "Product API route unavailable: /profile")
 * read like internals and users reported them as bugs in themselves.
 */
function friendlyProfileError(error: unknown, fallback: string): string {
  if (isInvalidOrExpiredTokenError(error)) {
    return "We couldn't verify your session with the server. Signing out and back in usually fixes this.";
  }
  if (isProductApiUnavailableError(error)) {
    return "Edutu's servers are unreachable right now. Your edits stay on this page — try saving again in a moment.";
  }
  return error instanceof Error ? error.message : fallback;
}

const INTEREST_OPTIONS = [
  "Scholarships",
  "Fellowships",
  "Internships",
  "Grants",
  "Research",
  "Exchange programs",
  "Competitions",
  "Conferences",
  "Volunteering",
  "Bootcamps",
  "Online courses",
  "Jobs",
];

const DESTINATION_OPTIONS = [
  "United States",
  "United Kingdom",
  "Canada",
  "Germany",
  "Australia",
  "France",
  "Netherlands",
  "Sweden",
  "Norway",
  "Switzerland",
  "Italy",
  "Spain",
  "Ireland",
  "Japan",
  "South Korea",
  "China",
  "Singapore",
  "United Arab Emirates",
  "South Africa",
  "New Zealand",
];

function toggleTag(list: string[], value: string): string[] {
  const exists = list.some((v) => v.toLowerCase() === value.toLowerCase());
  return exists
    ? list.filter((v) => v.toLowerCase() !== value.toLowerCase())
    : [...list, value];
}

const COUNTRY_FLAGS = new Map(
  COUNTRIES.map((entry) => [entry.name.toLowerCase(), entry.flag]),
);

const countryFlag = (name: string) => COUNTRY_FLAGS.get(name.toLowerCase());

// Popular destinations first, then the rest of the catalog — the dropdown's
// search makes the full list navigable.
const ALL_COUNTRY_NAMES = [
  ...DESTINATION_OPTIONS,
  ...COUNTRIES.map((entry) => entry.name).filter(
    (name) => !DESTINATION_OPTIONS.includes(name),
  ),
];

export default function ProfilePage() {
  const navigate = useNavigate();
  const { getToken } = useClerkAuth();
  const { user: clerkUser } = useUser();
  const { user, signOut } = useAppAuth();

  const [isSigningOut, setIsSigningOut] = useState(false);
  const [profile, setProfile] = useState<BackendProfile | null>(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [country, setCountry] = useState("");
  const [citizenship, setCitizenship] = useState("");
  const [school, setSchool] = useState("");
  const [courseOfStudy, setCourseOfStudy] = useState("");
  const [degree, setDegree] = useState("");
  const [cgpa, setCgpa] = useState("");
  const [gradYear, setGradYear] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [interestedCountries, setInterestedCountries] = useState<string[]>([]);
  const [interests, setInterests] = useState<string[]>([]);
  const [skillsText, setSkillsText] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const isEditing = params.get("edit") === "matches";
  const profileStats = useProfileStats({ enabled: !isEditing });
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const previousEditing = useRef(false);
  const currentEntry = useRef<string | null>(location.key);
  useEffect(() => {
    currentEntry.current = location.key;
    return () => { currentEntry.current = null; };
  }, [location.key]);

  function openEditor() {
    const next = new URLSearchParams(params);
    next.set("edit", "matches");
    setParams(next, { state: { ...location.state, profileEditorFromOverview: true } });
  }
  function closeEditor() {
    if (location.state?.profileEditorFromOverview) {
      navigate(-1);
    } else {
      const next = new URLSearchParams(params);
      next.delete("edit");
      setParams(next, { replace: true, state: location.state });
    }
  }
  const [error, setError] = useState<string | null>(null);
  const [sessionBroken, setSessionBroken] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const statusRef = useRef<HTMLDivElement | null>(null);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [baseline, setBaseline] = useState<string | null>(null);
  const [baselinePending, setBaselinePending] = useState(false);

  const formSnapshot = useMemo(
    () =>
      JSON.stringify([
        fullName,
        country,
        citizenship,
        school,
        courseOfStudy,
        degree,
        cgpa,
        gradYear,
        dateOfBirth,
        interestedCountries,
        interests,
        skillsText,
      ]),
    [
      fullName,
      country,
      citizenship,
      school,
      courseOfStudy,
      degree,
      cgpa,
      gradYear,
      dateOfBirth,
      interestedCountries,
      interests,
      skillsText,
    ],
  );
  const isDirty = baseline !== null && formSnapshot !== baseline;

  // hydrateForm/prefill mark the next rendered snapshot as the clean baseline;
  // reading it from an effect keeps the comparison in sync with what the
  // member actually sees in the inputs.
  useEffect(() => {
    if (!baselinePending) return;
    setBaselinePending(false);
    setBaseline(formSnapshot);
  }, [baselinePending, formSnapshot]);

  useEffect(
    () => () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    },
    [],
  );

  const showSaved = useCallback((message: string) => {
    setSavedMessage(message);
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    savedTimerRef.current = setTimeout(() => setSavedMessage(null), 4000);
  }, []);

  const scrollToStatus = useCallback(() => {
    requestAnimationFrame(() => {
      statusRef.current?.scrollIntoView?.({ block: "center" });
    });
  }, []);

  const withFreshTokenRetry = useCallback(
    <T,>(request: (token: string) => Promise<T>) => withProductSession(getToken, request),
    [getToken],
  );

  const hydrateForm = useCallback(
    (savedProfile: BackendProfile | null) => {
      const nextProfile: Partial<BackendProfile> = savedProfile ?? { fullName: clerkUser?.fullName, email: clerkUser?.primaryEmailAddress?.emailAddress };
      setProfile(savedProfile);
      setFullName(
        nextProfile.fullName ||
          nextProfile.full_name ||
          nextProfile.name ||
          user?.name ||
          "",
      );
      setEmail(nextProfile.email || user?.email || "");
      setCountry(
        typeof nextProfile.country === "string" ? nextProfile.country : "",
      );
      setCitizenship(nextProfile.citizenship ?? "");
      setSchool(
        typeof nextProfile.school === "string" ? nextProfile.school : "",
      );
      setCourseOfStudy(
        typeof nextProfile.courseOfStudy === "string"
          ? nextProfile.courseOfStudy
          : typeof nextProfile.major === "string"
            ? nextProfile.major
            : "",
      );
      setDegree(
        typeof nextProfile.degree === "string" ? nextProfile.degree : "",
      );
      setCgpa(nextProfile.cgpa == null ? "" : String(nextProfile.cgpa));
      setGradYear(
        nextProfile.gradYear == null ? "" : String(nextProfile.gradYear),
      );
      setDateOfBirth(formatDateInput(nextProfile.dateOfBirth));
      setInterestedCountries(
        Array.isArray(nextProfile.interestedCountries)
          ? nextProfile.interestedCountries.filter(Boolean)
          : [],
      );
      setInterests(
        Array.isArray(nextProfile.interests)
          ? nextProfile.interests.filter(Boolean)
          : [],
      );
      setSkillsText(
        Array.isArray(nextProfile.skills) ? nextProfile.skills.join(", ") : "",
      );
      setBaselinePending(true);
    },
    [clerkUser?.fullName, clerkUser?.primaryEmailAddress?.emailAddress, user?.email, user?.name],
  );

  /**
   * When the backend can't be reached the form still opens editable with
   * whatever Clerk knows client-side, instead of a wall of empty fields.
   */
  const prefillFromClerk = useCallback(() => {
    setFullName((current) => current || clerkUser?.fullName || user?.name || "");
    setEmail(
      (current) =>
        current ||
        clerkUser?.primaryEmailAddress?.emailAddress ||
        user?.email ||
        "",
    );
    setBaselinePending(true);
  }, [clerkUser, user?.email, user?.name]);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSessionBroken(false);
    try {
      hydrateForm(await withFreshTokenRetry(fetchBackendProfile));
    } catch (loadError) {
      if (isInvalidOrExpiredTokenError(loadError)) {
        setSessionBroken(true);
      } else {
        setError(friendlyProfileError(loadError, "Unable to load profile."));
      }
      prefillFromClerk();
    } finally {
      setLoading(false);
    }
  }, [hydrateForm, prefillFromClerk, withFreshTokenRetry]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    if (isEditing && !previousEditing.current) {
      editorHeading.current?.focus();
    } else if (!isEditing && previousEditing.current) {
      hydrateForm(profile);
      editButton.current?.focus();
    }
    previousEditing.current = isEditing;
  }, [isEditing, profile, hydrateForm]);

  const skills = useMemo(() => parseSkills(skillsText), [skillsText]);
  const calculatedAge = useMemo(() => calculateAge(dateOfBirth), [dateOfBirth]);
  const completeness = profile?.completeness;
  const completenessPercent = completeness?.percent ?? 0;

  const handleSignOut = async (destination: string = "/") => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      await signOut();
      navigate(destination);
    } finally {
      setIsSigningOut(false);
    }
  };

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || loading || !isDirty) return;
    const entry = location.key;
    setSaving(true);
    setError(null);
    setSavedMessage(null);

    // Email is deliberately absent: it's the sign-in identity. Changing it
    // must go through Clerk's verified email flow, not a profile PATCH.
    const payload: ProfileUpdateInput = {
      fullName: fullName.trim() || null,
      country: country.trim() || null,
      school: school.trim() || null,
      courseOfStudy: courseOfStudy.trim() || null,
      degree: degree.trim() || null,
      cgpa: parseOptionalNumber(cgpa),
      gradYear: parseOptionalNumber(gradYear),
      ...(dateOfBirth !== formatDateInput(profile?.dateOfBirth) ? { dateOfBirth: dateOfBirth || null } : {}),
      ...(citizenship !== (profile?.citizenship ?? "") ? { citizenship: citizenship || null } : {}),
      interestedCountries:
        interestedCountries.length > 0 ? interestedCountries : null,
      interests: interests.length > 0 ? interests : null,
      skills: skills.length > 0 ? skills : null,
    };

    try {
      hydrateForm(
        await withFreshTokenRetry((token) =>
          updateBackendProfile(token, payload),
        ),
      );
      clearRecommendationCache();
      // Ride-along sync of the engine's preferred categories/regions —
      // best-effort, never blocks or fails the profile save itself.
      void withFreshTokenRetry((token) =>
        syncOpportunityPreferences(token, {
          interests,
          interestedCountries,
        }),
      ).catch(() => {});
      setSessionBroken(false);
      if (currentEntry.current === entry) {
        showSaved("Profile saved. Your matches will use these details.");
        closeEditor();
      }
    } catch (saveError) {
      if (isInvalidOrExpiredTokenError(saveError)) {
        setSessionBroken(true);
      } else {
        setError(friendlyProfileError(saveError, "Unable to save profile."));
      }
    } finally {
      setSaving(false);
      if (currentEntry.current === entry) scrollToStatus();
    }
  };

  // Moved here from the dashboard: latest saves and tracked applications,
  // newest first. Same shape the home sidebar used to render.
  const recentActivity = useMemo(() => {
    const savedItems = profileStats.savedRecords.slice(0, 3).map((bookmark) => ({
      id: `bookmark-${bookmark.id}`,
      title: `Saved ${bookmark.opportunity_title}`,
      date: formatTimeAgo(bookmark.created_at),
      timestamp: new Date(bookmark.created_at).getTime(),
      icon: <Bookmark size={16} />,
    }));

    const applicationItems = profileStats.applicationRecords
      .slice(0, 3)
      .map((application) => ({
        id: `application-${application.id}`,
        title: `Tracked ${application.opportunity_title}`,
        date: formatTimeAgo(application.created_at || application.applied_at || ""),
        timestamp: new Date(application.created_at || application.applied_at || "").getTime(),
        icon: <Send size={16} />,
      }));

    return [...savedItems, ...applicationItems]
      .filter((item) => Number.isFinite(item.timestamp))
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 5);
  }, [profileStats.savedRecords, profileStats.applicationRecords]);

  return (
    <div data-release-draft-managed data-release-busy={saving || isDirty} className="min-h-[100dvh] bg-surface-body text-text-primary">
      <PullToRefresh
        onRefresh={loadProfile}
        disabled={isEditing || loading || saving}
        className="min-h-[calc(100dvh-4rem)]"
      >
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {!isEditing && <>
          <header className="mb-5 hidden items-end justify-between lg:flex">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand">
                Account
              </p>
              <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight">
                Your profile
              </h1>
              <p className="mt-1 text-sm text-text-muted">
                Keep your details current to get more relevant opportunities.
              </p>
            </div>
          </header>

          <section className="grid gap-4 rounded-[20px] border border-subtle bg-surface-layer p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.72fr)] lg:items-center lg:px-6 lg:py-5">
            <div className="flex min-w-0 items-center gap-4">
              {clerkUser?.imageUrl ? (
                <img
                  src={clerkUser.imageUrl}
                  alt=""
                  className="h-14 w-14 shrink-0 rounded-2xl object-cover"
                />
              ) : (
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-brand text-lg font-semibold text-white">
                  {displayName(profile, user?.name).charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <p className="truncate text-base font-semibold lg:text-lg">
                  {displayName(profile, user?.name)}
                </p>
                <p className="mt-0.5 truncate text-sm text-text-muted">
                  {profile?.email || user?.email || "Signed in member"}
                </p>
              </div>
            </div>
            <ProfileCompleteness
              percent={completenessPercent}
              updatedAt={
                profile?.updatedAt || profile?.updated_at
                  ? formatDate(profile.updatedAt || profile.updated_at)
                  : undefined
              }
            />
          </section>

          <ProfileQuickStats stats={profileStats} />

          {recentActivity.length > 0 && (
            <section className="mt-5 min-w-0 overflow-hidden rounded-[20px] border border-subtle bg-surface-layer p-4 sm:p-5 lg:p-6">
              <div className="mb-4 flex min-w-0 flex-wrap items-start justify-between gap-3 sm:mb-5">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div className="rounded-xl bg-warning/10 p-2 text-warning">
                    <Sparkles size={18} />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold">Recent Activity</h2>
                    <p className="text-xs leading-5 text-text-muted">
                      Latest saved and tracked opportunities
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {(profileStats.saved ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => navigate("/saved")}
                      className="text-2xs font-semibold uppercase tracking-[0.12em] text-brand transition hover:text-brand-600"
                    >
                      Saved
                    </button>
                  )}
                  {(profileStats.applications ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => navigate("/applications")}
                      className="text-2xs font-semibold uppercase tracking-[0.12em] text-brand transition hover:text-brand-600"
                    >
                      Applied
                    </button>
                  )}
                </div>
              </div>

              <div className="grid min-w-0 gap-1 lg:grid-cols-2 lg:gap-2">
                {recentActivity.map((item) => (
                  <div
                    key={item.id}
                    className="group flex min-w-0 items-start gap-3 rounded-xl p-2.5 transition-colors hover:bg-surface-elevated sm:items-center sm:p-3"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-success/10 text-success">
                      {item.icon}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 break-words text-xs font-medium leading-5 transition-colors group-hover:text-brand">
                        {item.title}
                      </p>
                      <p className="text-2xs font-medium text-text-muted">
                        {item.date}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-subtle pt-3 text-xs font-medium text-text-muted sm:mt-5 sm:pt-4">
                <span>Saved {profileStats.saved ?? 0}</span>
                <span>Applications {profileStats.applications ?? 0}</span>
              </div>
            </section>
          )}

          </>}

          <div ref={statusRef} aria-live="polite">
            {sessionBroken ? (
              <div className="mt-5 rounded-2xl border border-warning/30 bg-warning/10 p-4">
                <div className="flex items-start gap-3">
                  <ShieldAlert size={18} className="mt-0.5 shrink-0 text-warning" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-text-primary">
                      We couldn't verify your session with the server
                    </p>
                    <p className="mt-1 text-sm leading-6 text-text-secondary">
                      Your details are safe on this page, but saving needs a
                      fresh sign-in. If this message comes back right after
                      you sign in again, the problem is on our side — no need
                      to keep retrying, we're already on it.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void handleSignOut("/auth")}
                        disabled={isSigningOut}
                        className="inline-flex h-9 items-center gap-2 rounded-xl bg-brand px-3 text-xs font-semibold text-white transition hover:bg-brand-600 disabled:cursor-wait disabled:opacity-60"
                      >
                        {isSigningOut ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <LogOut size={14} />
                        )}
                        Sign out & back in
                      </button>
                      <button
                        type="button"
                        onClick={() => void loadProfile()}
                        disabled={loading}
                        className="inline-flex h-9 items-center gap-2 rounded-xl border border-subtle bg-surface-layer px-3 text-xs font-semibold text-text-secondary transition hover:bg-surface-elevated disabled:cursor-wait disabled:opacity-60"
                      >
                        <RefreshCw
                          size={14}
                          className={loading ? "animate-spin" : undefined}
                        />
                        Try again
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {error ? (
              <div className="mt-5 rounded-2xl border border-danger/20 bg-danger/10 p-4 text-sm font-semibold text-danger">
                {error}
              </div>
            ) : null}

            {savedMessage ? (
              <div className="mt-5 flex items-center gap-2 rounded-2xl border border-success/20 bg-success/10 p-4 text-sm font-semibold text-success">
                <CheckCircle2 size={17} className="shrink-0" />
                {savedMessage}
              </div>
            ) : null}
          </div>

          <div className={isEditing ? "profile-editor" : "mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]"}>
            <form
              onSubmit={saveProfile}
              aria-labelledby="profile-details-heading"
              className="min-w-0 rounded-xl border border-subtle bg-surface-layer p-4 sm:p-6"
            >
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 id="profile-details-heading" ref={editorHeading} tabIndex={-1}
                  className="font-display text-xl font-medium tracking-tight text-text-primary">
                  {isEditing ? "Edit profile" : "Profile details"}
                </h2>
                {!isEditing && (
                  <button type="button" ref={editButton} onClick={openEditor} disabled={loading}
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-brand hover:bg-surface-elevated disabled:opacity-60">
                    <PencilLine size={16} aria-hidden="true" /> Edit profile
                  </button>
                )}
              </div>
              {isEditing ? (
                <fieldset disabled={loading || saving} className="min-w-0">
                  <legend className="sr-only">Profile details</legend>
                  <ProfileEditorSections initialSection={params.get("section")} panels={{
                    Personal: <>
                      <div className="sm:col-span-2">
                        <Label htmlFor="profile-full-name">Full name</Label>
                        <Input id="profile-full-name" autoComplete="name" value={fullName}
                          onChange={event => setFullName(event.target.value)} />
                      </div>
                      <div>
                        <Label htmlFor="profile-country">Country of residence</Label>
                        <select id="profile-country" autoComplete="country-name" value={country} onChange={event => setCountry(event.target.value)}>
                          <option value="">Select a country</option>
                          {country && !COUNTRIES.some(entry => entry.name === country) && <option>{country}</option>}
                          {COUNTRIES.map(entry => <option key={entry.name} value={entry.name}>{entry.name}</option>)}
                        </select>
                      </div>
                      <div>
                        <Label htmlFor="profile-citizenship">Country of citizenship</Label>
                        <select id="profile-citizenship" aria-describedby="citizenship-help" value={citizenship} onChange={event => setCitizenship(event.target.value)}>
                          <option value="">Unspecified</option>
                          {citizenship && !COUNTRIES.some(entry => entry.name === citizenship) && <option>{citizenship}</option>}
                          {COUNTRIES.map(entry => <option key={entry.name} value={entry.name}>{entry.name}</option>)}
                        </select>
                        <p id="citizenship-help" className="mt-1.5 text-xs text-text-muted">Optional. Used for citizenship requirements.</p>
                      </div>
                      <div>
                        <Label htmlFor="profile-date-of-birth">Date of birth</Label>
                        <Input id="profile-date-of-birth" autoComplete="bday" type="date" value={dateOfBirth}
                          onChange={event => setDateOfBirth(event.target.value)} />
                        {calculatedAge !== null && <p className="mt-1.5 text-xs text-text-muted">Age {calculatedAge}</p>}
                      </div>
                      {email && <dl className="min-w-0 self-center">
                        <dt className="text-sm font-medium text-text-secondary">Sign-in email</dt>
                        <dd className="mt-1 break-all text-sm text-text-primary">{email}</dd>
                      </dl>}
                    </>,
                    Education: <>
                      <div className="sm:col-span-2">
                        <Label htmlFor="profile-school">School or university</Label>
                        <Input id="profile-school" value={school} onChange={event => setSchool(event.target.value)} />
                      </div>
                      <div>
                        <Label htmlFor="profile-course-of-study">Course of study</Label>
                        <Input id="profile-course-of-study" placeholder="e.g. Computer science" value={courseOfStudy}
                          onChange={event => setCourseOfStudy(event.target.value)} />
                      </div>
                      <div>
                        <Label htmlFor="profile-degree">Degree level</Label>
                        <Input id="profile-degree" placeholder="e.g. Undergraduate" value={degree} onChange={event => setDegree(event.target.value)} />
                      </div>
                      <div>
                        <Label htmlFor="profile-cgpa">Cumulative GPA</Label>
                        <Input id="profile-cgpa" type="number" min={0} max={10} step="any" inputMode="decimal" value={cgpa}
                          onChange={event => setCgpa(event.target.value)} />
                      </div>
                      <div>
                        <Label htmlFor="profile-grad-year">Graduation year</Label>
                        <Input id="profile-grad-year" type="number" min={1900} max={2200} inputMode="numeric"
                          value={gradYear} onChange={event => setGradYear(event.target.value)} />
                      </div>
                    </>,
                    Preferences: <>
                      <div className="sm:col-span-2">
                        <span className="profile-field-label">Where you want to study or work</span>
                        <MultiSelectDropdown label="Where you want to study or work" options={ALL_COUNTRY_NAMES}
                          selected={interestedCountries} onToggle={value => setInterestedCountries(current => toggleTag(current, value))}
                          placeholder="Select countries" searchPlaceholder="Search countries" optionPrefix={countryFlag} />
                      </div>
                      <div className="sm:col-span-2">
                        <span className="profile-field-label">Opportunity interests</span>
                        <MultiSelectDropdown label="Opportunity interests" options={INTEREST_OPTIONS}
                          selected={interests} onToggle={value => setInterests(current => toggleTag(current, value))}
                          placeholder="Select interests" searchPlaceholder="Search or add an interest" allowCustom />
                      </div>
                      <div className="sm:col-span-2">
                        <Label htmlFor="profile-skills">Skills</Label>
                        <Textarea id="profile-skills" rows={3} aria-describedby="profile-skills-help"
                          value={skillsText} onChange={event => setSkillsText(event.target.value)} />
                        <p id="profile-skills-help" className="mt-1.5 text-xs text-text-muted">Separate skills with a comma or a new line.</p>
                      </div>
                    </>,
                  }} />
                </fieldset>
              ) : loading && !profile ? (
                <p className="text-sm text-text-muted" role="status">
                  Loading profile details…
                </p>
              ) : (
                <ProfileDetailsSummary
                  fullName={
                    profile?.fullName ||
                    profile?.full_name ||
                    profile?.name ||
                    user?.name
                  }
                  country={
                    typeof profile?.country === "string"
                      ? profile.country
                      : null
                  }
                  school={profile?.school}
                  courseOfStudy={profile?.courseOfStudy || profile?.major}
                  degree={profile?.degree}
                  cgpa={profile?.cgpa}
                  gradYear={profile?.gradYear}
                  dateOfBirth={
                    profile?.dateOfBirth ? formatDate(profile.dateOfBirth) : null
                  }
                  interestedCountries={profile?.interestedCountries}
                  interests={profile?.interests}
                  skills={profile?.skills}
                />
              )}

              {isEditing ? (
                <div className="profile-editor-actions">
                  <button type="button" onClick={closeEditor} disabled={saving}
                    className="border border-subtle px-5 text-sm font-medium text-text-secondary hover:bg-surface-elevated disabled:opacity-60">
                    Cancel
                  </button>
                  <button type="submit" disabled={saving || loading || !isDirty}
                    className="inline-flex items-center justify-center gap-2 bg-brand px-5 text-sm font-medium text-white disabled:opacity-50">
                    {saving && <Loader2 size={16} aria-hidden="true" className="motion-safe:animate-spin" />}
                    {saving ? "Saving…" : "Save changes"}
                  </button>
                </div>
              ) : null}
            </form>

            {!isEditing && <aside className="space-y-5">
              <div className="rounded-[20px] border border-subtle bg-surface-layer p-3">
                <p className="px-2 pb-1 pt-2 text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">
                  Account
                </p>
                <nav className="mt-1 space-y-1">
                  {(
                    [
                      { label: "Settings", icon: Settings, to: "/app/settings" },
                      {
                        label: "Saved opportunities",
                        icon: Bookmark,
                        to: "/app/saved",
                      },
                      {
                        label: "My applications",
                        icon: Send,
                        to: "/app/applications",
                      },
                    ] as const
                  ).map(({ label, icon: Icon, to }) => (
                    <button
                      key={to}
                      type="button"
                      onClick={() => navigate(to)}
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-text-secondary transition hover:bg-surface-elevated hover:text-text-primary"
                    >
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-surface-elevated text-text-secondary">
                        <Icon size={17} />
                      </span>
                      <span className="flex-1 truncate">{label}</span>
                      <ChevronRight size={16} className="text-text-muted" />
                    </button>
                  ))}
                </nav>
                <div className="mt-1 border-t border-subtle pt-1">
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    disabled={isSigningOut}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-danger transition hover:bg-danger/10 disabled:cursor-wait disabled:opacity-60"
                  >
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-danger/10 text-danger">
                      {isSigningOut ? (
                        <Loader2 size={17} className="animate-spin" />
                      ) : (
                        <LogOut size={17} />
                      )}
                    </span>
                    <span className="flex-1 truncate">
                      {isSigningOut ? "Signing out…" : "Log out"}
                    </span>
                  </button>
                </div>
              </div>

              <div
                className="rounded-[20px] border border-subtle bg-surface-layer p-5"
              >
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Sparkles size={17} />
                  Match readiness
                </div>
                {completeness?.missing.length ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {completeness.missing.map((field) => (
                      <span
                        key={field.key}
                        className="rounded-xl bg-warning/10 px-2.5 py-1 text-xs font-semibold text-warning"
                      >
                        {field.label}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="mt-3 text-sm font-semibold leading-6 text-text-muted">
                    Your profile has the core details needed for better
                    matching.
                  </p>
                )}
              </div>

              {skills.length > 0 ? (
                <div
                  className="rounded-[20px] border border-subtle bg-surface-layer p-5"
                >
                  <p className="text-sm font-semibold">Skill tags</p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {skills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded-xl bg-brand/10 px-2.5 py-1 text-xs font-semibold text-brand"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
            </aside>}
          </div>
        </main>
      </PullToRefresh>
    </div>
  );
}
