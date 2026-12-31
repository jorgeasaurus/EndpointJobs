const STATIC_ASSET = /\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|mjs|json|webmanifest|woff2?)$/i;

export const AUTH_LOOKUP_TIMEOUT_MS = 2000;
export const AUTH_TOKEN_TIMEOUT_MS = 8000;

type FetchInput = RequestInfo | URL;

function pathOf(input: FetchInput): string {
  const href = typeof input === "string" || input instanceof URL ? String(input) : input.url;
  return URL.canParse(href) ? new URL(href).pathname : "";
}

/** The refresh POST can rotate the token. Other auth calls stay on the short deadline. */
export function authFetchTimeoutMs(input: FetchInput): number {
  return pathOf(input).endsWith("/auth/v1/token") ? AUTH_TOKEN_TIMEOUT_MS : AUTH_LOOKUP_TIMEOUT_MS;
}

export function authFetchSignal(
  input: FetchInput,
  init?: RequestInit,
  timeout: (ms: number) => AbortSignal = AbortSignal.timeout
): AbortSignal {
  const deadline = timeout(authFetchTimeoutMs(input));
  return init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
}

export function fetchWithAuthDeadline(input: FetchInput, init?: RequestInit): Promise<Response> {
  return fetch(input, { ...init, signal: authFetchSignal(input, init) });
}

/** True when a Supabase client request targets /auth/v1/* rather than /rest/v1/* database or RPC calls. */
export function isSupabaseAuthRequest(input: FetchInput): boolean {
  return /(?:^|\/)auth\/v1\//.test(pathOf(input));
}

/** Applies the auth deadline only to /auth/v1/* requests, so database and RPC calls are not cut off at 2s. */
export function fetchWithAuthOnlyDeadline(
  input: FetchInput,
  init?: RequestInit,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  return fetchImpl(input, isSupabaseAuthRequest(input) ? { ...init, signal: authFetchSignal(input, init) } : init);
}

const publicTrees = ["/api/jobs", "/api/board", "/api/mcp", "/mcp"];
const publicPaths = ["/api/internal/revalidate", "/api/visits"];

/** Paths that must keep working without a session refresh. */
export function skipsSessionRefresh(pathname: string): boolean {
  const isUnder = (tree: string) => pathname === tree || pathname.startsWith(`${tree}/`);
  if (isUnder("/api/board/saved")) return false;
  return publicTrees.some(isUnder)
    || publicPaths.includes(pathname)
    || /^\/_next\/(?:static|image)/.test(pathname)
    || STATIC_ASSET.test(pathname);
}
