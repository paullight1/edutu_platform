import { useRef, useState } from "react";
import {
  Bell,
  BellOff,
  CheckCheck,
  RefreshCcw,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useNotifications } from "../hooks/useNotifications";
import type { AppNotification } from "../types/notification";
import { safeInternalAppPath } from "../features/community-calls/deepLinks";
import { Dialog, DialogContent } from "./ui/Dialog";

interface NotificationInboxProps {
  isOpen?: boolean;
  onClose?: () => void;
  variant?: "modal" | "page";
}

const control =
  "inline-flex min-h-11 items-center justify-center gap-2 text-sm font-medium text-text-secondary hover:text-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50 motion-safe:active:scale-[0.97] motion-safe:transition-transform motion-safe:duration-100";
const reminderKeys = [
  "deadlineReminders",
  "goalReminders",
  "opportunityAlerts",
] as const;

function notificationTime(value: string, language: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const minutes = Math.max(
    0,
    Math.floor((Date.now() - date.getTime()) / 60000),
  );
  const relative = new Intl.RelativeTimeFormat(language, {
    numeric: "auto",
    style: "short",
  });
  if (minutes === 0) return relative.format(0, "second");
  if (minutes < 60) return relative.format(-minutes, "minute");
  if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), "hour");
  if (minutes < 10080)
    return relative.format(-Math.floor(minutes / 1440), "day");
  return date.toLocaleDateString(language, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function NotificationInbox({
  isOpen = true,
  onClose,
  variant = "modal",
}: NotificationInboxProps) {
  const inbox = useNotifications();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  async function act(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setActionError(false);
    try {
      await action();
    } catch {
      setActionError(true);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function open(notification: AppNotification, path: string) {
    void act(async () => {
      if (!notification.readAt) await inbox.markAsRead(notification.id);
      if (path) {
        if (variant === "modal") onClose?.();
        navigate(path);
      }
    });
  }

  if (variant === "modal" && !isOpen) return null;
  const controlsBusy = busy || inbox.loading;
  const title = t("notifications.title");
  const content = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <div
          role="group"
          aria-label={t("notifications.filter")}
          className="flex items-center gap-5"
        >
          {(["all", "unread"] as const).map((filter) => (
            <button
              key={filter}
              type="button"
              disabled={busy}
              aria-pressed={inbox.filter === filter}
              onClick={() => {
                setActionError(false);
                inbox.changeFilter(filter);
              }}
              className={`${control} ${inbox.filter === filter ? "text-text-primary underline decoration-brand decoration-2 underline-offset-8" : ""}`}
            >
              {filter === "all" ? t("common.all") : t("notifications.unread")}
              {filter === "unread" && inbox.unreadCount > 0 && (
                <span className="tabular-nums text-brand">
                  {inbox.unreadCount}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="flex items-center">
          <button
            type="button"
            className={`${control} w-11`}
            disabled={controlsBusy}
            onClick={() => void act(inbox.refresh)}
            aria-label={t("notifications.refresh")}
            title={t("notifications.refresh")}
          >
            <RefreshCcw
              size={18}
              aria-hidden="true"
              className={inbox.loading ? "motion-safe:animate-spin" : ""}
            />
          </button>
          <button
            type="button"
            className={`${control} w-11 ${settingsOpen ? "text-brand" : ""}`}
            aria-expanded={settingsOpen}
            aria-controls="notification-reminders"
            aria-label={t("notifications.reminders")}
            title={t("notifications.reminders")}
            onClick={() => {
              if (!settingsOpen) void inbox.refreshPreferences();
              setSettingsOpen(!settingsOpen);
            }}
          >
            <Settings size={18} aria-hidden="true" />
          </button>
        </div>
      </div>

      {settingsOpen && (
        <section
          id="notification-reminders"
          aria-labelledby="reminder-title"
          className="py-5"
        >
          <h3
            id="reminder-title"
            className="mb-2 text-base font-medium text-text-primary"
          >
            {t("notifications.reminders")}
          </h3>
          {inbox.preferenceError ? (
            <div role="alert">
              <p className="text-sm text-text-secondary">
                {t("notifications.settingsError")}
              </p>
              <button
                type="button"
                className={control}
                onClick={() => void act(inbox.refreshPreferences)}
                disabled={busy}
              >
                {t("common.retry")}
              </button>
            </div>
          ) : inbox.preferences ? (
            reminderKeys.map((key) => (
              <label
                key={key}
                className="flex min-h-11 cursor-pointer items-center justify-between gap-4 text-sm text-text-secondary"
              >
                {t(`notifications.${key}`)}
                <input
                  type="checkbox"
                  className="size-4 accent-brand focus-visible:outline-brand-500"
                  checked={inbox.preferences![key]}
                  disabled={busy}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    void act(() => inbox.savePreferences({ [key]: checked }));
                  }}
                />
              </label>
            ))
          ) : (
            <p role="status" className="text-sm text-text-muted">
              {t("common.loading")}
            </p>
          )}
        </section>
      )}

      {actionError && (
        <p role="alert" className="py-2 text-sm text-danger">
          {t("notifications.actionError")}
        </p>
      )}
      {inbox.unreadCount > 0 && (
        <button
          type="button"
          className={`${control} mt-2 self-start text-brand`}
          disabled={controlsBusy}
          onClick={() => void act(inbox.markAllAsRead)}
        >
          <CheckCheck size={16} aria-hidden="true" />
          {t("notifications.markAllRead")}
        </button>
      )}
      {inbox.error && (
        <div role="alert" className="py-4 text-sm text-text-secondary">
          <p>{t("notifications.loadError")}</p>
          <button
            type="button"
            className={control}
            disabled={controlsBusy}
            onClick={() => void act(inbox.refresh)}
          >
            {t("common.retry")}
          </button>
        </div>
      )}

      {inbox.notifications.length > 0 ? (
        <ul
          className="mt-3 space-y-2"
          aria-label={title}
          aria-busy={inbox.loading}
        >
          {inbox.notifications.map((item) => {
            const path = safeInternalAppPath(item.metadata?.url, "");
            return (
              <li key={item.id} className="flex items-start gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <h3
                    className={`text-base font-medium leading-snug [overflow-wrap:anywhere] ${item.readAt ? "text-text-secondary" : "text-text-primary"}`}
                  >
                    {path || !item.readAt ? (
                      <button
                        type="button"
                        disabled={busy}
                        className="block w-full text-start hover:text-brand focus-visible:outline-brand-500"
                        onClick={() => open(item, path)}
                      >
                        {item.title}
                      </button>
                    ) : (
                      item.title
                    )}
                  </h3>
                  {item.body && (
                    <p className="mt-1 whitespace-pre-line text-sm leading-5 text-text-secondary [overflow-wrap:anywhere]">
                      {item.body}
                    </p>
                  )}
                  <div className="mt-2 flex items-center gap-2 text-xs text-text-muted">
                    {!item.readAt && (
                      <span className="font-medium text-brand">
                        {t("notifications.unread")}
                      </span>
                    )}
                    <time dateTime={item.createdAt}>
                      {notificationTime(
                        item.createdAt,
                        i18n.resolvedLanguage || "en",
                      )}
                    </time>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  className={`${control} w-11 shrink-0 text-text-muted hover:text-danger`}
                  aria-label={t("notifications.deleteItem", {
                    title: item.title,
                  })}
                  onClick={() =>
                    void act(() => inbox.deleteNotification(item.id))
                  }
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : inbox.loading ? (
        <p role="status" className="py-12 text-center text-sm text-text-muted">
          {t("common.loading")}
        </p>
      ) : (
        !inbox.error &&
        !inbox.hasMore && (
          <div
            role="status"
            className="mx-auto flex max-w-sm flex-col items-center px-4 py-16 text-center sm:py-20"
          >
            {inbox.filter === "unread" ? (
              <BellOff
                size={28}
                aria-hidden="true"
                className="text-text-muted"
              />
            ) : (
              <Bell size={28} aria-hidden="true" className="text-text-muted" />
            )}
            <h3 className="mt-4 text-lg font-medium text-text-primary">
              {t(
                inbox.filter === "unread"
                  ? "notifications.emptyUnread"
                  : "notifications.emptyInbox",
              )}
            </h3>
            {inbox.filter === "unread" ? (
              <button
                type="button"
                className={`${control} mt-1 text-brand`}
                onClick={() => inbox.changeFilter("all")}
              >
                {t("notifications.viewAll")}
              </button>
            ) : (
              <p className="mt-2 text-sm leading-6 text-text-muted">
                {t("notifications.emptyHint")}
              </p>
            )}
          </div>
        )
      )}
      {inbox.hasMore && (
        <button
          type="button"
          disabled={controlsBusy}
          className={`${control} mt-2 self-center`}
          onClick={() => void act(inbox.fetchMore)}
        >
          {t("notifications.more")}
        </button>
      )}
    </>
  );

  if (variant === "page")
    return (
      <section
        aria-label={title}
        className="mx-auto flex w-full max-w-2xl flex-col px-4 pb-12 pt-2 sm:px-6"
      >
        <h1 className="sr-only">{title}</h1>
        {content}
      </section>
    );
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose?.();
      }}
    >
      <DialogContent
        ariaLabel={title}
        overlayClassName="justify-end p-0"
        className="flex h-full max-w-md flex-col overflow-y-auto rounded-none border-0 p-5"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-medium text-text-primary">{title}</h2>
          <button
            type="button"
            aria-label={t("common.close")}
            className={`${control} w-11`}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        {content}
      </DialogContent>
    </Dialog>
  );
}
