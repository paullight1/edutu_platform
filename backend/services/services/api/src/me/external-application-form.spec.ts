import { externalApplicationForm, previewExternalForm, requiresLearnerWriting } from "./external-application-form";

const google = "https://docs.google.com/forms/d/e/PublicTestForm/viewform";
const short = new URL("https://forms.gle/Example");
const jotform = new URL("https://example.jotform.com/262730593166865");
const html = (text: string) => new Response(text, { headers: { "content-type": "text/html" } });
afterEach(() => jest.restoreAllMocks());

it("follows a Google short link, discards prefilled values and reads only public question text", async () => {
  const fetcher = jest.spyOn(global, "fetch")
    .mockResolvedValueOnce(Response.redirect(google + "?entry.111=private"))
    .mockResolvedValueOnce(html(`<form><a href="https://accounts.google.com/">Sign in to save progress</a>
        <div role="listitem"><div><div role="heading">Email <span aria-label="Required question">*</span></div>
        <div id="hint">Use your own email.</div></div><input type="email" value="private"></div>
        <div role="listitem" hidden><div role="heading">Hidden field</div><input></div>
        <input type="hidden" value="token"></form>`));
  await expect(previewExternalForm(short)).resolves.toEqual({
    state: "questions", questions: [{ label: "Email", required: true, hint: "Use your own email." }],
  });
  expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([short.href, google]);
  for (const [, options] of fetcher.mock.calls) {
    expect(options).toMatchObject({ redirect: "manual", credentials: "omit", headers: { Accept: "text/html" } });
    expect(options).not.toHaveProperty("body");
  }
});

it("reads a Jotform grouped-choice caption and excludes hidden conditional fields", async () => {
  jest.spyOn(global, "fetch").mockResolvedValueOnce(html(`<form class="jotform-form">
    <li class="form-line jf-required"><span class="form-label">Which track?<span class="form-required">*</span></span><input type="radio"></li>
    <li class="form-line"><label class="form-label">Short answer</label><textarea maxlength="700"></textarea></li>
    <li class="form-line"><label class="form-label">Full name</label><input maxlength="80"><input maxlength="60"></li>
    <li class="form-line form-field-hidden"><label class="form-label">Later step</label><input></li></form>`));
  await expect(previewExternalForm(jotform)).resolves.toEqual({
    state: "questions", questions: [
      { label: "Which track?", required: true }, { label: "Short answer", required: false, maxLength: 700 },
      { label: "Full name", required: false },
    ],
  });
});

it.each([
  ["https://accounts.google.com/ServiceLogin?continue=secret", "account"],
  [google.replace(/viewform$/, "closedform"), "closed"],
  ["https://elsewhere.example/sign-in", "provider_step"],
  ["https://docs.google.com/forms/d/e/OtherForm/viewform", "provider_step"],
])("stops at a redirect without accessing the destination", async (destination, state) => {
  const fetcher = jest.spyOn(global, "fetch").mockResolvedValueOnce(Response.redirect(destination));
  await expect(previewExternalForm(new URL(google))).resolves.toEqual({ state });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  "https://docs.google.com.example.org/forms/d/e/Example/viewform",
  "https://docs.google.com/forms/d/e/Example/edit",
  "https://forms.gle:9443/Example",
  "https://user@form.jotform.com/12345678",
  "http://form.jotform.com/12345678",
])("never fetches an unrecognized or private form route", async href => {
  const fetcher = jest.spyOn(global, "fetch");
  await expect(previewExternalForm(new URL(href))).resolves.toEqual({ state: "provider_step" });
  expect(fetcher).not.toHaveBeenCalled();
});

it("reports inaccessible or oversized responses without presenting a blank question list", async () => {
  jest.spyOn(global, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(html("<form><input type='password'></form>"))
    .mockResolvedValueOnce(html("x".repeat(1024 * 1024 + 1)))
    .mockResolvedValueOnce(html("<form><script>privateFields()</script></form>"))
    .mockRejectedValueOnce(new Error("timeout"));
  for (const state of ["account", "account", "unavailable", "provider_step", "unavailable"])
    await expect(previewExternalForm(jotform)).resolves.toEqual({ state });
});

it("identifies supported portal shapes without treating a lookalike or editor as a provider", () => {
  expect(externalApplicationForm(new URL("https://apply.interfolio.com/195527"))?.kind).toBe("account");
  expect(externalApplicationForm(new URL("https://airtable.com/appExample/pagExample/form"))?.kind).toBe("hosted");
  expect(externalApplicationForm(new URL("https://tally.so/r/Example"))?.name).toBe("Tally");
  expect(externalApplicationForm(new URL("https://tally.so.example/r/Example"))).toBeUndefined();
  expect(externalApplicationForm(new URL("https://docs.google.com/forms/d/example/edit"))).toBeUndefined();
});

it("binds authorship policy to the reviewed entry, including account-path variants of the same Google form", () => {
  expect(requiresLearnerWriting(new URL("https://docs.google.com/forms/u/1/d/e/1FAIpQLSfbFmNW--pv_UjMnJEvnPeOCOSjtZbZTinEdroaIVSS0xT9Tg/viewform"))).toBe(true);
  expect(requiresLearnerWriting(new URL("https://tally.so/r/Ar7QeB?ref=example"))).toBe(true);
  expect(requiresLearnerWriting(new URL("https://tally.so/r/OtherEntry"))).toBe(false);
});

it("reads only public questions for the exact Greenhouse board and posting", async () => {
  const listing = new URL("https://job-boards.greenhouse.io/example/jobs/123456?gh_src=tracking");
  const form = { id: 123456, questions: [{ label: "Resume/CV", required: true, fields: [{ type: "input_file" }, { type: "textarea", value: "ignore" }] }] };
  const fetcher = jest.spyOn(global, "fetch").mockResolvedValueOnce(Response.json(form))
    .mockResolvedValueOnce(Response.json({ ...form, id: 999999 }));
  await expect(previewExternalForm(listing)).resolves.toEqual({
    state: "questions", questions: [{ label: "Resume/CV", required: true, fileUpload: true }],
  });
  expect(fetcher).toHaveBeenCalledWith("https://boards-api.greenhouse.io/v1/boards/example/jobs/123456?questions=true",
    expect.objectContaining({ redirect: "error", credentials: "omit" }));
  await expect(previewExternalForm(listing)).resolves.toEqual({ state: "provider_step" });
});

it("uses the public Lever apply page for a job permalink", async () => {
  const listing = "https://jobs.lever.co/example/4738ae75-9f7b-4082-b129-69fb82f6d7b2";
  const fetcher = jest.spyOn(global, "fetch").mockResolvedValueOnce(html(`<form id="application-form">
    <li class="application-question"><label><span class="application-label">Transcript<span class="required">✱</span></span>
    <input type="file" accept=".PDF,application/pdf,.pdf"></label></li></form>`));
  await expect(previewExternalForm(new URL(listing + "?ref=tracking"))).resolves.toEqual({
    state: "questions", questions: [{ label: "Transcript", required: true, fileUpload: true, acceptedTypes: [".pdf", "application/pdf"] }],
  });
  expect(String(fetcher.mock.calls[0][0])).toBe(listing + "/apply");
});
