import { NextResponse } from "next/server";

import { expireAuthCookies, signOutRedirectUrl, signOutRequestAllowed } from "@/lib/auth/sign-out-navigation";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import { fetchWithAuthDeadline } from "@/lib/supabase/session-refresh";

export async function POST(request: Request) {
  const { headers } = request;
  const allowed = signOutRequestAllowed(headers.get("x-forwarded-host") ?? headers.get("host"), {
    origin: headers.get("origin"),
    site: headers.get("sec-fetch-site"),
    referer: headers.get("referer"),
    hasCookie: Boolean(headers.get("cookie")?.trim()),
    proto: headers.get("x-forwarded-proto")
  });
  if (!allowed) return new NextResponse("Sign out must come from this site", { status: 403 });

  const redirect = NextResponse.redirect(signOutRedirectUrl(request.url), 303);
  if (!isSupabaseConfigured()) return redirect;

  // auth-js 2.118 still posts /logout for scope "local". A session-load failure
  // returns before _removeSession(), so a failed revoke expires the cookies here.
  try {
    const supabase = await createClient({ fetch: fetchWithAuthDeadline });
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) expireAuthCookies(request, redirect);
  } catch {
    expireAuthCookies(request, redirect);
  }
  return redirect;
}
