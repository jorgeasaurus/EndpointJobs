import { buildOAuthRedirectTo } from "@/lib/auth/safe-next-path";
import { createClient } from "@/lib/supabase/client";

export type OAuthProvider = "google" | "github";

export const signInStartError = "Sign-in could not start. Try again in a moment.";

type OAuthStart = { provider: OAuthProvider; redirectTo: string };

/** Sends the browser to the provider. Resolves to a message when that did not start. */
export async function startProviderSignIn(
  provider: OAuthProvider,
  {
    origin = window.location.origin,
    pathAndQuery = `${window.location.pathname}${window.location.search}`,
    start = startOAuth
  }: {
    origin?: string;
    pathAndQuery?: string;
    start?: (input: OAuthStart) => Promise<{ error: { message: string } | null }>;
  } = {}
): Promise<string | null> {
  const redirectTo = buildOAuthRedirectTo(origin, pathAndQuery);
  try {
    const { error } = await start({ provider, redirectTo });
    return error ? signInStartError : null;
  } catch {
    return signInStartError;
  }
}

function startOAuth({ provider, redirectTo }: OAuthStart) {
  return createClient().auth.signInWithOAuth({ provider, options: { redirectTo } });
}
