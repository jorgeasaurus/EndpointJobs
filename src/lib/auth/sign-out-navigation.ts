import type { NextResponse } from "next/server";

import { isForeignSite, originMatchesHost } from "./same-origin";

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
  if (isForeignSite(headers.site)) return false;
  const source = headers.origin || headers.referer;
  return source ? originMatchesHost(source, host, headers.proto) : !headers.hasCookie;
}

const AUTH_COOKIE_NAME = /^sb-[A-Za-z0-9._-]*-auth-token[A-Za-z0-9._-]*$/;

/** sb-*-auth-token* names from a Cookie header, including chunked .0/.1 cookies. */
export function authCookiesToClear(cookieHeader: string | null): string[] {
  // Trim only surrounding whitespace. A CR, LF, or other character inside the
  // name fails the pattern so it cannot be copied into Set-Cookie.
  const names = (cookieHeader ?? "").split(";").map((part) => part.split("=", 1)[0]?.trim() ?? "");
  return [...new Set(names.filter((name) => AUTH_COOKIE_NAME.test(name)))];
}

/** Matches the cookies @supabase/ssr sets: Path=/, SameSite=Lax, not HttpOnly, and no Secure flag. */
export function expireAuthCookies(request: Request, response: NextResponse) {
  for (const name of authCookiesToClear(request.headers.get("cookie"))) {
    response.cookies.set(name, "", { path: "/", maxAge: 0, sameSite: "lax", httpOnly: false });
  }
}
