import { load } from "cheerio/slim";

export type ExternalForm = { name: string; kind: "preview" | "account" | "hosted" };
type PublicQuestion = {
  label: string;
  required: boolean;
  hint?: string;
  fileUpload?: true;
  acceptedTypes?: string[];
  maxLength?: number;
};
export type FormPreview =
  | { state: "questions"; questions: PublicQuestion[] }
  | { state: "account" | "closed" | "provider_step" | "unavailable" };

const googleResponder = /^\/forms\/(?:u\/\d+\/)?d\/(e\/)?([A-Za-z0-9_-]+)\/viewform\/?$/;
const jotformHost = /^(?:[a-z0-9-]+\.)?jotform\.com$/;
const greenhouseHosts = new Set(["boards.greenhouse.io", "job-boards.greenhouse.io"]);
const greenhouseJob = /^\/([a-z0-9_-]+)\/jobs\/(\d+)\/?$/i;
const leverJob = /^\/([a-z0-9_-]+)\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})(?:\/apply)?\/?$/i;

// Reviewed entry routes. Rules and sources for this intake are in the December provider audit.
const learnerWrittenEntries = new Set([
  "https://tally.so/r/Ar7QeB",
  "https://www.ted.immerse.education/public-speaking-challenge",
  "https://docs.google.com/forms/d/e/1FAIpQLSfbFmNW--pv_UjMnJEvnPeOCOSjtZbZTinEdroaIVSS0xT9Tg/viewform",
]);

export function requiresLearnerWriting(url: URL | null) {
  if (!url || url.username || url.password) return false;
  const entry = responderUrl(url) ?? url;
  return learnerWrittenEntries.has(entry.origin + entry.pathname.replace(/\/$/, ""));
}

// Construct a public responder URL from its ID. Never forward prefilled answers,
// edit links, account selectors, fragments or query-string access tokens.
function responderUrl(url: URL): URL | undefined {
  if (url.protocol !== "https:" || url.port || url.username || url.password) return;
  const match = url.hostname === "docs.google.com" && googleResponder.exec(url.pathname);
  if (match) return new URL(`https://docs.google.com/forms/d/${match[1] ?? ""}${match[2]}/viewform`);
  if (url.hostname === "forms.gle" && /^\/[A-Za-z0-9]+\/?$/.test(url.pathname))
    return new URL(url.pathname, url.origin);
  if (jotformHost.test(url.hostname) && /^\/\d{8,20}\/?$/.test(url.pathname))
    return new URL(url.pathname, url.origin);
  if (greenhouseHosts.has(url.hostname) && greenhouseJob.test(url.pathname)) return new URL(url.pathname, url.origin);
  const lever = ["jobs.lever.co", "jobs.eu.lever.co"].includes(url.hostname) && leverJob.exec(url.pathname);
  if (lever) return new URL(`/${lever[1]}/${lever[2]}/apply`, url.origin);
}

export function externalApplicationForm(url: URL | null): ExternalForm | undefined {
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port) return;
  if (responderUrl(url)) {
    if (jotformHost.test(url.hostname)) return { name: "Jotform", kind: "preview" };
    if (greenhouseHosts.has(url.hostname)) return { name: "Greenhouse", kind: "preview" };
    if (leverJob.test(url.pathname)) return { name: "Lever", kind: "preview" };
    return { name: "Google Forms", kind: "preview" };
  }
  const { hostname, pathname } = url;
  if (hostname === "apply.interfolio.com" && /^\/\d+\/?$/.test(pathname)) return { name: "Interfolio", kind: "account" };
  if (hostname.endsWith(".myworkdayjobs.com")) return { name: "Workday", kind: "account" };
  if (/^career\d*\.successfactors\.(com|eu)$/.test(hostname)) return { name: "SAP SuccessFactors", kind: "account" };
  if (hostname === "my.technovation.org" && pathname === "/register") return { name: "Technovation", kind: "account" };
  if (hostname === "www.ted.immerse.education" && pathname.replace(/\/$/, "") === "/public-speaking-challenge") return { name: "Learning to Be Heard", kind: "hosted" };
  if (hostname === "www.google.com" && pathname.startsWith("/about/careers/applications/jobs/")) return { name: "Google Careers", kind: "account" };
  if (hostname === "airtable.com" && /^\/(?:app\w+\/pag\w+\/form|shr\w+)\/?$/.test(pathname)) return { name: "Airtable", kind: "hosted" };
  if (hostname === "tally.so" && /^\/r\/\w+\/?$/.test(pathname)) return { name: "Tally", kind: "hosted" };
  if (hostname.endsWith(".typeform.com") && /^\/to\/\w+\/?$/.test(pathname)) return { name: "Typeform", kind: "hosted" };
  if (["forms.office.com", "forms.microsoft.com"].includes(hostname) && /^\/(?:r|e)\/[a-z0-9]+\/?$/i.test(pathname))
    return { name: "Microsoft Forms", kind: "hosted" };
}

// Bound the decoded body as well as the request duration, even for chunked HTML.
async function readText(response: Response, contentType: string) {
  const limit = 1024 * 1024;
  if (response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== contentType ||
      Number(response.headers.get("content-length")) > limit) return;
  const reader = response.body?.getReader();
  if (!reader) return;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size).toString("utf8");
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

function publishedQuestions(html: string, hostname: string): FormPreview {
  const $ = load(html);
  $("script,style,noscript,template,[hidden],[aria-hidden=true]").remove();
  const google = hostname === "docs.google.com";
  const lever = hostname === "jobs.lever.co" || hostname === "jobs.eu.lever.co";
  const candidates = google ? $("form [role=listitem]") : lever ? $("#application-form .application-question") : $("form.jotform-form li.form-line");
  const questions: PublicQuestion[] = [];
  for (const element of candidates) {
    const item = $(element);
    if (item.hasClass("form-field-hidden") || /display\s*:\s*none/i.test(item.attr("style") ?? "")) continue;
    const control = item.find('input:not([type=hidden]),textarea,select,[role=listbox],[role=radio],[role=checkbox],[role=radiogroup]');
    if (!control.length) continue;
    const heading = item.find(google ? '[role=heading]' : lever ? '.application-label,.text-label' : '.form-label').first();
    const required = item.hasClass("jf-required") || item.find('[aria-label="Required question"],[aria-required=true],[required],.required').length > 0;
    const hint = google ? heading.siblings('div[id]').filter((_, el) =>
      !$(el).find('input,button,select,textarea,[role=button]').length).first().text().replace(/\s+/gu, " ").trim() : "";
    heading.find('[aria-label="Required question"],.form-required,.required').remove();
    heading.find('br').replaceWith(' ');
    heading.find('div,p').prepend(' ').append(' ');
    const label = heading.text().replace(/\s+/gu, " ").trim();
    if (!label) continue;
    const question: PublicQuestion = { label: label.length > 320 ? label.slice(0, 319) + "…" : label, required };
    if (hint) question.hint = hint.length > 400 ? hint.slice(0, 399) + "…" : hint;
    const files = control.filter('input[type=file]');
    if (files.length) {
      question.fileUpload = true;
      if (files.length === 1) {
        const types = (files.attr('accept') ?? '').toLowerCase().split(',').map(t => t.trim())
          .filter(t => /^(?:\.[a-z0-9][a-z0-9.-]{0,20}|[a-z0-9.-]+\/(?:[a-z0-9.+-]+|\*))$/.test(t) && t.length <= 96);
        if (types.length && types.length <= 12) question.acceptedTypes = [...new Set(types)];
      }
    }
    // A multi-part question can give different limits to its individual inputs.
    if (control.length === 1 && control.is('textarea,input:not([type]),input[type=text],input[type=email],input[type=url],input[type=tel],input[type=search]')) {
      const length = control.attr('maxlength');
      if (length && /^\d+$/.test(length) && Number.isSafeInteger(Number(length))) question.maxLength = Number(length);
    }
    questions.push(question);
    if (questions.length === 40) break;
  }
  if (questions.length) return { state: "questions", questions };
  const message = $("body").text().replace(/\s+/gu, " ");
  if (google && /\bis no longer accepting responses\b/i.test(message)) return { state: "closed" };
  if ($('input[type=password]').length) return { state: "account" };
  return { state: "provider_step" };
}

async function greenhouseQuestions(url: URL, signal: AbortSignal): Promise<FormPreview> {
  const match = greenhouseJob.exec(url.pathname)!;
  const response = await fetch(`https://boards-api.greenhouse.io/v1/boards/${match[1]}/jobs/${match[2]}?questions=true`,
    { redirect: "error", credentials: "omit", signal, headers: { Accept: "application/json" } });
  try {
    const body = response.ok && await readText(response, "application/json");
    if (!body) return { state: "unavailable" };
    const job = JSON.parse(body);
    if (String(job?.id) !== match[2] || !Array.isArray(job.questions)) return { state: "provider_step" };
    const questions: PublicQuestion[] = [];
    for (const q of job.questions) {
      if (typeof q?.label !== "string" || !q.label.trim()) continue;
      const question: PublicQuestion = { label: q.label.trim().slice(0, 320), required: q.required === true };
      if (Array.isArray(q.fields) && q.fields.some(field => field?.type === "input_file")) question.fileUpload = true;
      questions.push(question);
      if (questions.length === 40) break;
    }
    return questions.length ? { state: "questions", questions } : { state: "provider_step" };
  } finally { await response.body?.cancel().catch(() => {}); }
}

export async function previewExternalForm(listingUrl: URL): Promise<FormPreview> {
  let url = responderUrl(listingUrl);
  if (!url) return { state: "provider_step" };
  const signal = AbortSignal.timeout(6000);
  try {
    if (greenhouseHosts.has(url.hostname)) return await greenhouseQuestions(url, signal);
    for (let hop = 0; hop < 3; hop++) {
      const response = await fetch(url, { redirect: "manual", signal, credentials: "omit",
        headers: { Accept: "text/html" } });
      try {
        if (response.status === 401) return { state: "account" };
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          const location = response.headers.get("location");
          if (!location) return { state: "unavailable" };
          const next = new URL(location, url);
          const google = url.hostname === "forms.gle" || url.hostname === "docs.google.com";
          if (google && next.origin === "https://accounts.google.com") return { state: "account" };
          if (url.hostname === "docs.google.com" && next.origin === url.origin &&
              next.pathname === url.pathname.replace(/viewform$/, "closedform")) return { state: "closed" };
          // Only expand a public Google short link or follow the same responder ID.
          const dest = responderUrl(next);
          if (!dest || !(url.hostname === "forms.gle" && dest.hostname === "docs.google.com" ||
              jotformHost.test(url.hostname) && jotformHost.test(dest.hostname) &&
              dest.pathname.replace(/\/$/, "") === url.pathname.replace(/\/$/, ""))) return { state: "provider_step" };
          url = dest;
          continue;
        }
        if (!response.ok) return { state: response.status === 403 ? "provider_step" : "unavailable" };
        const html = await readText(response, "text/html");
        return html ? publishedQuestions(html, url.hostname) : { state: "unavailable" };
      } finally {
        await response.body?.cancel().catch(() => {});
      }
    }
  } catch { return { state: "unavailable" }; }
  return { state: "provider_step" };
}
