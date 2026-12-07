import { useEffect, useState } from "react";
import { useAuth, useUser } from "@clerk/clerk-react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { withProductSession } from "../lib/clerkToken";
import { productApiRequest } from "../services/productApi";

export type MessagingProvider = "whatsapp" | "telegram";
type LinkStatus = { available: boolean; connected: boolean; canDisconnect?: boolean; chatNumber?: string | null; botUsername?: string | null };

function chatLink(channel: MessagingProvider, status: LinkStatus | null, message: string) {
  if (channel === "whatsapp") {
    const number = status?.chatNumber;
    return number && /^[1-9]\d{6,14}$/.test(number) ? "https://wa.me/" + number + "?text=" + encodeURIComponent(message) : null;
  }
  const name = status?.botUsername;
  if (!name || !/^[A-Za-z][A-Za-z0-9_]{1,28}bot$/i.test(name)) return null;
  const proof = /^LINK ([a-f0-9]{24})$/.exec(message);
  const start = proof ? "link_" + proof[1] : message === "LINK" ? "link" : "matches";
  return "https://t.me/" + name + "?start=" + start;
}
const button = "inline-flex min-h-11 items-center justify-center rounded-lg border border-subtle px-4 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50";
const primary = button + " bg-brand text-white";

export default function MessagingSettingsPage({ channel }: { channel: MessagingProvider }) {
  const { user } = useUser();
  const { hash } = useLocation();
  const token = new URLSearchParams(hash.slice(1)).get("link");
  return <Connection key={JSON.stringify([user?.id, token, channel])} channel={channel} token={token} account={user?.primaryEmailAddress?.emailAddress || user?.fullName || ""} />;
}

function Connection({ channel, token, account }: { channel: MessagingProvider; token: string | null; account: string }) {
  const { getToken } = useAuth();
  const { t } = useTranslation();
  const label = (key: string, values?: Record<string, string>) => t("messaging." + key, { channel: t("messaging." + channel), ...values });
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
    withProductSession(getToken, session => productApiRequest<LinkStatus>("/" + channel + "/link", session, { signal: controller.signal }))
      .then(data => { if (!controller.signal.aborted) setStatus(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    const refresh = () => { if (document.visibilityState === "visible") setRevision(value => value + 1); };
    document.addEventListener("visibilitychange", refresh);
    return () => { controller.abort(); document.removeEventListener("visibilitychange", refresh); };
  }, [channel, getToken, revision, action]);

  async function submit(kind: "claim" | "unlink") {
    if (action) return;
    setNotice("");
    setAction(kind);
    try {
      if (kind === "claim") {
        const result = await withProductSession(getToken, session => productApiRequest<{ command: string }>("/" + channel + "/claim", session, {
          method: "POST", body: JSON.stringify({ token }), maxAttempts: 1,
        }));
        setCommand(result.command);
      } else {
        await withProductSession(getToken, session => productApiRequest<void>("/" + channel + "/link", session, { method: "DELETE" }));
        setStatus(current => current && { ...current, connected: false, canDisconnect: false });
        setCommand("");
        setNotice("disconnected");
      }
    } catch (error) {
      setNotice(kind === "claim" && (error as { status?: number })?.status === 409 ? "expired" : "actionError");
    } finally {
      setAction(null);
    }
  }

  const openChat = (message: string, key: string) => {
    const href = chatLink(channel, status, message);
    return href && <a className={primary} href={href} target="_blank" rel="noopener noreferrer">{label(key)}</a>;
  };
  return (
    <main className="mx-auto max-w-lg space-y-5 px-4 py-6 text-text-primary">
      <Link to="/app/settings" className="inline-flex min-h-11 items-center text-brand underline">{label("back")}</Link>
      <h1 className="font-display text-2xl font-medium">{label("title")}</h1>
      <div className="space-y-4 border-t border-subtle pt-5">
        {failed ? <>
          <p role="alert">{label("checkError")}</p>
          <button className={button} onClick={() => setRevision(value => value + 1)}>{t("common.retry")}</button>
        </> : !status ? <p role="status">{t("common.loading")}</p> : !status.available ? <p>{label("unavailable")}</p> : status.connected ? <>
          <p>{label("connected")}</p>
          <p className="text-sm text-text-secondary">{label("commands")}</p>
          <div className="flex flex-wrap gap-3">
            {openChat("MATCHES", "openChat")}
          </div>
        </> : validToken && notice !== "expired" ? <>
          <p>{label("claim", { account: account || label("account") })}</p>
          {command ? <>
            <p>{label("sendProof")}</p>
            <code dir="ltr" className="block select-all break-all rounded-lg bg-surface-elevated p-3">{command}</code>
            <div className="flex flex-wrap gap-3">
              {openChat(command, "openChat")}
              <button className={button} onClick={async () => {
                try { await navigator.clipboard.writeText(command); setNotice("copied"); }
                catch { setNotice("copyManually"); }
              }}>{label("copy")}</button>
              <button className={button} onClick={() => setRevision(value => value + 1)}>{label("check")}</button>
            </div>
          </> : <button className={primary} disabled={!!action} onClick={() => void submit("claim")}>{label("getCode")}</button>}
        </> : <>
          <p>{label(token ? "expired" : "start")}</p>
          {openChat("LINK", "connect")}
          <p className="text-sm text-text-secondary">{label("instructions")}</p>
        </>}
        {!failed && status?.canDisconnect && !status.connected && <p>{label("previousLink")}</p>}
        {!failed && status && (status.connected || status.canDisconnect) &&
          <button className={button} disabled={!!action} onClick={() => void submit("unlink")}>{label("disconnect")}</button>}
        {notice && notice !== "expired" && <p role="status">{label(notice)}</p>}
      </div>
    </main>
  );
}
