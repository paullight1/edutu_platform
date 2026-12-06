import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import AppearanceSettings from "./AppearanceSettings";
import ReminderSettings from "./ReminderSettings";
import WebPushSettings from "./WebPushSettings";
import LanguageSwitcher from "./LanguageSwitcher";
import MemberSettingsPanel from "./MemberSettingsPanel";
import { usePersonalization } from "../hooks/usePersonalization";

export default function SettingsPage() {
  const { t } = useTranslation();
  const { preferences } = usePersonalization();
  const selectionCount =
    (preferences?.interests.length ?? 0) +
    (preferences?.careerGoals.length ?? 0);

  return (
    <main aria-label={t("settings.title")} className="settings-page mx-auto w-full max-w-3xl px-4 pb-6 pt-5 sm:px-6 sm:py-6 lg:px-8">
      <h1 className="mb-6 hidden text-2xl font-medium text-text-primary lg:block">
        {t("settings.title")}
      </h1>

      <SettingsGroup title={t("settings.preferences")}>
        <Link
          to="/app/personalization"
          className="group flex min-h-14 w-full items-center gap-3 border-b border-subtle px-4 py-3 transition hover:bg-surface-elevated"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-text-primary">
              {t("settings.feed")}
            </span>
            <span className="mt-0.5 block truncate text-xs text-text-muted">
              {selectionCount > 0
                ? t("settings.selection", { count: selectionCount })
                : t("settings.choose")}
            </span>
          </span>
          <ChevronRight size={18} className="shrink-0 text-text-muted transition group-hover:translate-x-0.5" />
        </Link>
        <AppearanceSettings />
        <div className="flex min-h-14 items-center gap-4 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-text-primary">{t("settings.language.title")}</p>
          </div>
          <div className="w-32 max-w-[50%]">
            <LanguageSwitcher />
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup title={t("settings.sections.notifications")}>
        <WebPushSettings />
        <ReminderSettings />
      </SettingsGroup>

      <SettingsGroup title={t("settings.apps")}>
        {(["whatsapp", "telegram"] as const).map(channel => <Link
          key={channel}
          to={"/" + channel}
          className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-text-primary hover:bg-surface-elevated"
        >
          {t("messaging." + channel)}
          <ChevronRight size={18} className="text-text-muted" />
        </Link>)}
      </SettingsGroup>

      <div className="[&_section>div.overflow-hidden]:rounded-[8px]">
        <MemberSettingsPanel />
      </div>
    </main>
  );
}

function SettingsGroup({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-6">
      <h2 className="mb-2 text-base font-medium text-text-primary">
        {title}
      </h2>
      <div className="overflow-hidden rounded-[8px] border border-subtle bg-surface-layer">
        {children}
      </div>
    </section>
  );
}
