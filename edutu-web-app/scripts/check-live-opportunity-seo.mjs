import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const origin = new URL(process.argv[2] || "https://www.edutu.org").origin;
const canonicalOrigin = new URL(process.argv[3] || origin).origin;
const routes = ["/opportunities", "/opportunities?page=2", "/opportunities/scholarships"];

async function listingLinks(path) {
  const response = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, 200, path);
  const { document } = new JSDOM(await response.text(), { url: response.url }).window;
  assert.equal(document.querySelector('link[rel="canonical"]')?.href, canonicalOrigin + path, path + " canonical");
  assert.ok(document.querySelector('script[type="module"][src]'), path + " missing interactive shell");
  const links = new Set([...document.querySelectorAll("a[href]")].map(link => new URL(link.href).pathname)
    .filter(name => /^\/opportunity\/[^/]+$/.test(name)));
  assert.ok(links.size > 0, path + " has no listing links before JavaScript runs");
  console.log(path, links.size, "distinct listing links");
  return links;
}

const results = await Promise.allSettled(routes.map(listingLinks));
for (const result of results) {
  if (result.status === "rejected") {
    console.error(result.reason.message);
    process.exitCode = 1;
  }
}
if (results[0].status === "fulfilled" && results[1].status === "fulfilled") {
  assert.ok([...results[1].value].some(link => !results[0].value.has(link)), "page 2 repeats page 1");
}
const sitemap = await fetch(new URL("/sitemaps/opportunities.xml", origin), { signal: AbortSignal.timeout(15000) });
assert.equal(sitemap.status, 200, "opportunity sitemap");
const xml = new JSDOM(await sitemap.text(), { contentType: "text/xml" }).window.document;
const indexed = new Set([...xml.querySelectorAll("url > loc")].map(loc => new URL(loc.textContent.trim()).pathname));
assert.ok(indexed.size, "opportunity sitemap has no listing URLs");
if (results[0].status === "fulfilled") {
  for (const link of results[0].value) assert.ok(indexed.has(link), "current listing missing from sitemap: " + link);
}
