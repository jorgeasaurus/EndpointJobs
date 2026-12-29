import { normalizeHost, originMatchesHost } from "./same-origin";

export const SIGN_OUT_PATH = "/auth/sign-out";

export function signOutRedirectUrl(requestUrl: string): URL {
  return new URL("/", new URL(requestUrl).origin);
}

/**
 * Cross-site and sibling-subdomain posts must not clear a session.
 * A missing Origin is rejected when cookies or a mismatched Referer are present,
 * while cookie-less non-browser clients without Origin/Sec-Fetch-Site/Referer remain allowed.
 */
export function signOutRequestAllowed(
  host: string | null,
  headers: {
    origin: string | null;
    site: string | null;
    referer?: string | null;
    hasCookie?: boolean;
    proto?: string | null;
  }
): boolean {
  const site = headers.site?.trim().toLowerCase() || null;
  if (site !== null && site !== "same-origin") return false;

  const normalizedHost = normalizeHost(host);
  if (headers.origin) {
    return originMatchesHost(headers.origin, normalizedHost, headers.proto);
  }

  if (headers.referer) {
    return originMatchesHost(headers.referer, normalizedHost, headers.proto);
  }

  if (headers.hasCookie) return false;
  return true;
}

const AUTH_COOKIE_NAME = /^sb-[A-Za-z0-9._-]*-auth-token[A-Za-z0-9._-]*$/;

/** sb-*-auth-token* names from a Cookie header, including chunked .0/.1 cookies. */
export function authCookiesToClear(cookieHeader: string | null): string[] {
  if (!cookieHeader) return [];
  const names = new Set<string>();
  for (const part of cookieHeader.split(";")) {
    const name = part.split("=", 1)[0]?.trim() ?? "";
    // Trim only surrounding whitespace. A CR, LF, or other character inside the
    // name fails the pattern so it cannot be copied into Set-Cookie.
    if (AUTH_COOKIE_NAME.test(name)) names.add(name);
  }
  return [...names];
}
