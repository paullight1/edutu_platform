import { pathToFileURL } from "node:url";

export function apiCallback(base, channel) {
  let api;
  try {
    api = new URL(base);
  } catch {
    throw new Error("Supply the HTTPS API base URL.");
  }
  if (
    api.protocol !== "https:" ||
    api.username ||
    api.password ||
    api.search ||
    api.hash
  )
    throw new Error("Supply the HTTPS API base URL.");
  return api.href.replace(/\/$/, "") + "/" + channel + "/webhook";
}

export async function request(fetchImpl, url, options, operation) {
  try {
    return await fetchImpl(url, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    // Transport exceptions can contain a tokenized provider URL.
    throw new Error("Could not reach the service for " + operation + ".");
  }
}

export async function checkUnsigned(fetchImpl, callback) {
  const response = await request(
    fetchImpl,
    callback,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    },
    "the unsigned webhook check",
  );
  const data = await response.json().catch(() => null);
  if (
    response.status !== 403 ||
    !(
      data?.statusCode === 403 ||
      data?.error?.statusCode === 403 ||
      data?.success === false
    )
  )
    throw new Error(
      "The API webhook must reject an unsigned update with HTTP 403 and a JSON error. Received HTTP " +
        response.status +
        ".",
    );
}

export function runCli(url, run) {
  if (!process.argv[1] || pathToFileURL(process.argv[1]).href !== url) return;
  run(process.argv.slice(2), process.env, fetch)
    .then((result) => console.log(result))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
