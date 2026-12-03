import { useEffect, useState } from "react";
import { useAuth, useUser } from "@clerk/clerk-react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { withProductSession } from "../lib/clerkToken";
import { productApiRequest } from "../services/productApi";

type LinkStatus = { available: boolean; connected: boolean; chatNumber: string | null };
const button = "inline-flex min-h-11 items-center justify-center rounded-lg border border-subtle px-4 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50";
const primary = button + " bg-brand text-white";

export default function WhatsAppSettingsPage() {
  const { user } = useUser();
  const { hash } = useLocation();
  const token = new URLSearchParams(hash.slice(1)).get("link");
  return <Connection key={JSON.stringify([user?.id, token])} token={token} account={user?.primaryEmailAddress?.emailAddress || user?.fullName || ""} />;
}

function Connection({ token, account }: { token: string | null; account: string }) {
  const { getToken } = useAuth();
  const { t } = useTranslation();
  const [status, setStatus] = useState<LinkStatus | null>(null);
  const [command, setCommand] = useState("");
  const [action, setAction] = useState<"claim" | "unlink" | null>(null);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const validToken = !!token && /^[a-f0-9]{64}$/.test(token);

  useEffect(() => {
    if (action) return;
    const controller = new AbortController();
    setFailed(false);
    withProductSession(getToken, session => productApiRequest<LinkStatus>("/whatsapp/link", session, { signal: controller.signal }))
      .then(data => { if (!controller.signal.aborted) setStatus(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    const refresh = () => { if (document.visibilityState === "visible") setRevision(value => value + 1); };
    document.addEventListener("visibilitychange", refresh);
    return () => { controller.abort(); document.removeEventListener("visibilitychange", refresh); };
  }, [getToken, revision, action]);

  async function submit(kind: "claim" | "unlink") {
    if (action) return;
    setNotice("");
    setAction(kind);
    try {
      if (kind === "claim") {
        const result = await withProductSession(getToken, session => productApiRequest<{ command: string }>("/whatsapp/claim", session, {
          method: "POST", body: JSON.stringify({ token }), maxAttempts: 1,
        }));
        setCommand(result.command);
      } else {
        await withProductSession(getToken, session => productApiRequest<void>("/whatsapp/link", session, { method: "DELETE" }));
        setStatus(current => current && { ...current, connected: false });
        setCommand("");
        setNotice("disconnected");
      }
    } catch (error) {
      setNotice(kind === "claim" && (error as { status?: number })?.status === 409 ? "expired" : "actionError");
    } finally {
      setAction(null);
    }
  }

  const number = status?.chatNumber;
  const chatUrl = number && /^[1-9]\d{6,14}$/.test(number) ? "https://wa.me/" + number : null;
  const openChat = (message: string, label: string) => chatUrl && (
    <a className={primary} href={chatUrl + "?text=" + encodeURIComponent(message)} target="_blank" rel="noopener noreferrer">{t("whatsapp." + label)}</a>
  );
  return (
    <main className="mx-auto max-w-lg space-y-5 px-4 py-6 text-text-primary">
      <Link to="/app/settings" className="inline-flex min-h-11 items-center text-brand underline">{t("whatsapp.back")}</Link>
      <h1 className="font-display text-2xl font-medium">{t("whatsapp.title")}</h1>
      <div className="space-y-4 border-t border-subtle pt-5">
        {failed ? <>
          <p role="alert">{t("whatsapp.checkError")}</p>
          <button className={button} onClick={() => setRevision(value => value + 1)}>{t("common.retry")}</button>
        </> : !status ? <p role="status">{t("common.loading")}</p> : !status.available ? <p>{t("whatsapp.unavailable")}</p> : status.connected ? <>
          <p>{t("whatsapp.connected")}</p>
          <p className="text-sm text-text-secondary">{t("whatsapp.commands")}</p>
          <div className="flex flex-wrap gap-3">
            {openChat("MATCHES", "openChat")}
            <button className={button} disabled={!!action} onClick={() => void submit("unlink")}>{t("whatsapp.disconnect")}</button>
          </div>
        </> : validToken && notice !== "expired" ? <>
          <p>{t("whatsapp.claim", { account: account || t("whatsapp.account") })}</p>
          {command ? <>
            <p>{t("whatsapp.sendProof")}</p>
            <code dir="ltr" className="block select-all break-all rounded-lg bg-surface-elevated p-3">{command}</code>
            <div className="flex flex-wrap gap-3">
              {openChat(command, "openChat")}
              <button className={button} onClick={async () => {
                try { await navigator.clipboard.writeText(command); setNotice("copied"); }
                catch { setNotice("copyManually"); }
              }}>{t("whatsapp.copy")}</button>
              <button className={button} onClick={() => setRevision(value => value + 1)}>{t("whatsapp.check")}</button>
            </div>
          </> : <button className={primary} disabled={!!action} onClick={() => void submit("claim")}>{t("whatsapp.getCode")}</button>}
        </> : <>
          <p>{t(token ? "whatsapp.expired" : "whatsapp.start")}</p>
          {openChat("LINK", "connect")}
          <p className="text-sm text-text-secondary">{t("whatsapp.instructions")}</p>
        </>}
        {notice && notice !== "expired" && <p role="status">{t("whatsapp." + notice)}</p>}
      </div>
    </main>
  );
}
