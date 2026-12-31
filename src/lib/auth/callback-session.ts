import { PRIVACY_POLICY_VERSION } from "@/app/privacy/version";
import { safeRedirectUrl } from "@/lib/auth/safe-next-path";

type CallbackUser = {
  id: string;
  email?: string | null;
  identities?: Array<{ identity_data?: Record<string, unknown> | null }> | null;
};

/**
 * A failed code exchange returns home and does not sign out. signOut() defaults
 * to global scope, so it would revoke a session the browser already had.
 * Local sign-out is only for a session this callback just established and then
 * could not finish (no email, or the profile upsert failed).
 */
export async function handleAuthCallback(input: {
  requestUrl: string;
  exchangeCode: (code: string) => Promise<{ error: unknown; user: CallbackUser | null }>;
  upsertProfile: (profile: { id: string; email: string; privacyVersion: string }) => Promise<{ error: unknown }>;
  signOutLocal: () => Promise<unknown>;
}): Promise<URL> {
  const url = new URL(input.requestUrl);
  const home = new URL("/", url.origin);
  const code = url.searchParams.get("code");
  if (!code) return home;

  const { error, user } = await input.exchangeCode(code);
  if (error || !user) return home;

  const email = emailFromUser(user);
  if (email) {
    const saved = await input.upsertProfile({ id: user.id, email, privacyVersion: PRIVACY_POLICY_VERSION });
    if (!saved.error) return safeRedirectUrl(url.origin, url.searchParams.get("next"));
  }
  await input.signOutLocal();
  return home;
}

function emailFromUser(user: CallbackUser): string | undefined {
  return [user.email, ...(user.identities ?? []).map((identity) => identity.identity_data?.email)]
    .map((value) => typeof value === "string" ? value.trim() : "")
    .find(Boolean);
}
