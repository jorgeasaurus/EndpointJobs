/** Extracts the first host entry from a Host or X-Forwarded-Host header value. */
export function normalizeHost(hostHeader: string | null): string | null {
  const first = hostHeader?.split(",", 1)[0]?.trim().toLowerCase();
  return first || null;
}

/** Extracts the first protocol entry ("http" or "https") from X-Forwarded-Proto. */
export function normalizeProto(protoHeader: string | null | undefined): "http" | "https" | null {
  const first = protoHeader?.split(",", 1)[0]?.trim().toLowerCase();
  return first === "http" || first === "https" ? first : null;
}

/** Resolves the effective request host, preferring X-Forwarded-Host over Host. */
export function resolveRequestHost(request: Request): string | null {
  return normalizeHost(request.headers.get("x-forwarded-host") ?? request.headers.get("host"));
}

/** True when `headerValue` is an http(s) URL whose host (and optional protocol) matches `host`. */
export function originMatchesHost(
  headerValue: string | null,
  host: string | null,
  expectedProto?: string | null
): boolean {
  const normalizedHost = normalizeHost(host);
  if (!headerValue || !normalizedHost) return false;
  try {
    const parsed = new URL(headerValue);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const proto = normalizeProto(expectedProto);
    if (proto && parsed.protocol !== `${proto}:`) return false;
    return parsed.host.toLowerCase() === normalizedHost;
  } catch {
    return false;
  }
}

/** True when Content-Type has media type `application/json` (ignoring parameters such as charset). */
export function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  return contentType.split(";", 1)[0]?.trim().toLowerCase() === "application/json";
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
  options: { requireJson?: boolean } = {}
): SameOriginCheckResult {
  const site = request.headers.get("sec-fetch-site")?.trim().toLowerCase() || null;
  if (site !== null && site !== "same-origin") {
    return { ok: false, status: 403, error: "Cross-origin requests are not allowed" };
  }

  const host = resolveRequestHost(request);
  const proto = request.headers.get("x-forwarded-proto");
  if (!originMatchesHost(request.headers.get("origin"), host, proto)) {
    return { ok: false, status: 403, error: "Cross-origin requests are not allowed" };
  }

  if (options.requireJson && !isJsonContentType(request.headers.get("content-type"))) {
    return { ok: false, status: 415, error: "Content-Type must be application/json" };
  }

  return { ok: true };
}

/** Returns a JSON error Response when a mutation fails the guard, or null when allowed. */
export function rejectCrossOriginMutation(
  request: Request,
  options: { requireJson?: boolean } = {}
): Response | null {
  const result = checkSameOriginMutation(request, options);
  if (result.ok) return null;
  return Response.json({ error: result.error }, { status: result.status });
}
