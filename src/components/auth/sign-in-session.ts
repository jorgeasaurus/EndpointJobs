import { useSyncExternalStore } from "react";

import { devAuthFixture } from "@/lib/auth/dev-auth-fixture";
import { noAccount, type AccountSource, type SignInSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/env";

let session: SignInSession = { configured: isSupabaseConfigured(), account: noAccount };
let started = false;
const listeners = new Set<() => void>();

function publish(next: SignInSession) {
  session = next;
  for (const listener of listeners) listener();
}

/** The page loads the session once; signing in or out reloads the document. */
function loadSession() {
  if (started) return;
  const fixture = devAuthFixture(window.location.search, process.env.NODE_ENV !== "production");
  started = session.configured || fixture !== null;
  if (fixture) publish(fixture);
  else if (session.configured) void readAccount().then((account) => publish({ configured: true, account }));
}

async function readAccount(): Promise<AccountSource> {
  try {
    const { data } = await createClient().auth.getClaims();
    if (!data?.claims.sub) return noAccount;
    return { kind: "account", userId: data.claims.sub, email: data.claims.email || "Signed in" };
  } catch {
    return noAccount;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  loadSession();
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return session;
}

export function useSignInSession() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
