const webProtocols = ["http:", "https:"];

/** The first entry of a header that proxies may have appended to, trimmed and lowercased. */
function firstEntry(header: string | null | undefined, separator: "," | ";"): string {
  return header?.split(separator, 1)[0]?.trim().toLowerCase() ?? "";
}

/** Extracts the first host entry from a Host or X-Forwarded-Host header value. */
export function normalizeHost(hostHeader: string | null): string | null {
  return firstEntry(hostHeader, ",") || null;
}

/** Resolves the effective request host, preferring X-Forwarded-Host over Host. */
export function resolveRequestHost(request: Request): string | null {
  return normalizeHost(request.headers.get("x-forwarded-host") ?? request.headers.get("host"));
}

/** True when a Sec-Fetch-Site header is present and names anything but this origin. */
export function isForeignSite(secFetchSite: string | null): boolean {
  const site = secFetchSite?.trim().toLowerCase() || "same-origin";
  return site !== "same-origin";
}

/** True when `headerValue` is an http(s) URL whose host (and optional protocol) matches `host`. */
export function originMatchesHost(
  headerValue: string | null,
  host: string | null,
  expectedProto?: string | null
): boolean {
  const normalizedHost = normalizeHost(host);
  if (!headerValue || !normalizedHost || !URL.canParse(headerValue)) return false;
  const { protocol, host: headerHost } = new URL(headerValue);
  const forwarded = `${firstEntry(expectedProto, ",")}:`;
  const allowed = webProtocols.includes(forwarded) ? [forwarded] : webProtocols;
  return allowed.includes(protocol) && headerHost === normalizedHost;
}

/** True when Content-Type has media type `application/json` (ignoring parameters such as charset). */
export function isJsonContentType(contentType: string | null): boolean {
  return firstEntry(contentType, ";") === "application/json";
}

export type SameOriginCheckResult =
  | { ok: true }
  | { ok: false; status: 403 | 415; error: string };

/**
 * Strict same-origin / CSRF guard for cookie-authenticated account mutations.
 *
 * - Rejects any Sec-Fetch-Site header other than "same-origin" (blocking cross-site,
 *   same-site sibling subdomains, and opaque "none" requests).
 * - Requires an Origin header whose host matches the effective request host
 *   (x-forwarded-host ?? host) and forwarded protocol when present.
 * - When `requireJson` is true, requires Content-Type: application/json so HTML forms
 *   and simple text/plain cross-origin POSTs cannot hit JSON endpoints.
 */
export function checkSameOriginMutation(
  request: Request,
  { requireJson = false }: { requireJson?: boolean } = {}
): SameOriginCheckResult {
  const { headers } = request;
  const isSameOrigin = !isForeignSite(headers.get("sec-fetch-site"))
    && originMatchesHost(headers.get("origin"), resolveRequestHost(request), headers.get("x-forwarded-proto"));
  if (!isSameOrigin) return { ok: false, status: 403, error: "Cross-origin requests are not allowed" };
  if (requireJson && !isJsonContentType(headers.get("content-type"))) {
    return { ok: false, status: 415, error: "Content-Type must be application/json" };
  }
  return { ok: true };
}

/** Returns a JSON error Response when a mutation fails the guard, or null when allowed. */
export function rejectCrossOriginMutation(request: Request, options?: { requireJson?: boolean }): Response | null {
  const result = checkSameOriginMutation(request, options);
  return result.ok ? null : Response.json({ error: result.error }, { status: result.status });
}
