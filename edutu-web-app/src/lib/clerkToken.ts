export type ClerkTokenGetter = (options?: {
  skipCache?: boolean;
}) => Promise<string | null>;

let clerkTokenGetter:
  | (() => Promise<string | null | undefined>)
  | null = null;

/** Keep the Supabase token bridge available without loading the client library. */
export function setClerkTokenGetter(
  getToken: () => Promise<string | null | undefined>,
) {
  clerkTokenGetter = getToken;
}

export async function getClerkAccessToken(): Promise<string | null> {
  if (!clerkTokenGetter) return null;
  try {
    return (await clerkTokenGetter()) ?? null;
  } catch {
    return null;
  }
}

export async function getClerkSessionToken(
  getToken: ClerkTokenGetter,
  options: { forceRefresh?: boolean } = {},
): Promise<string | null> {
  const tokenPromise = options.forceRefresh
    ? getToken({ skipCache: true })
    : getToken();
  return tokenPromise.catch(() => null);
}

export async function getProductApiToken(
  getToken: ClerkTokenGetter,
  options: { forceRefresh?: boolean } = {},
): Promise<string | null> {
  return getClerkSessionToken(getToken, options);
}

export function isInvalidOrExpiredTokenError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  if ("status" in error && typeof error.status === "number") return error.status === 401;
  return /invalid or expired token|unauthorized|401/i.test(error.message);
}

/** Renew an expired Clerk session once, before surfacing a sign-in error. */
export async function withProductSession<T>(
  getToken: ClerkTokenGetter,
  request: (token: string) => Promise<T>,
): Promise<T> {
  const token = await getProductApiToken(getToken);
  if (token) {
    try {
      return await request(token);
    } catch (error) {
      if (!isInvalidOrExpiredTokenError(error)) throw error;
    }
  }
  const fresh = await getProductApiToken(getToken, { forceRefresh: true });
  if (!fresh) throw Object.assign(new Error("Invalid or expired token"), { status: 401 });
  return request(fresh);
}
