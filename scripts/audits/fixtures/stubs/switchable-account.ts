/**
 * Stands in for `@/lib/supabase/client` and `@/components/auth/sign-in-session` with a session
 * that changes in place, which the real store never does: it reloads the document instead.
 */
import { useSyncExternalStore } from "react";

import { noAccount, type SignInSession } from "@/lib/auth/session";
import { initialFilterState } from "@/components/job-board/filter-model";
import { encodePreferences } from "@/lib/account/preferences";

const savedRow = (jobId: string) => ({ job_id: jobId, job_snapshot: {}, saved_at: "2026-10-27T00:00:00.000Z" });

const accounts: Record<string, Record<string, unknown>> = {
  "user-a": {
    user_preferences: {
      schema_version: 1,
      filters: encodePreferences({ filters: initialFilterState, hideViewed: true, savedOnly: true })
    },
    job_views: [{ job_id: "job-2" }],
    saved_jobs: [savedRow("job-1")]
  },
  "user-b": { user_preferences: null, job_views: [], saved_jobs: [savedRow("job-3")] },
  "user-with-search": {
    user_preferences: {
      schema_version: 1,
      filters: encodePreferences({
        filters: { ...initialFilterState, query: "Intune" },
        hideViewed: false,
        savedOnly: false
      })
    },
    job_views: [],
    saved_jobs: [savedRow("job-4")]
  }
};

let session: SignInSession = { configured: true, account: noAccount };
const listeners = new Set<() => void>();

export function setSession(next: SignInSession) {
  session = next;
  for (const listener of listeners) listener();
}

export function signIn(userId: string) {
  setSession({ configured: true, account: { kind: "account", userId, email: `${userId}@example.com` } });
}

export function signOut() {
  setSession({ configured: true, account: noAccount });
}

export function useSignInSession() {
  return useSyncExternalStore(subscribe, () => session, () => session);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Account reads wait for this, so a test can look at the board before they answer. */
let gate = Promise.resolve();

/** Holds every later account read until the returned function runs. */
export function holdAccountReads() {
  let release = () => {};
  gate = new Promise((resolve) => {
    release = resolve;
  });
  return () => release();
}

export function createClient() {
  return {
    from: (table: string) => ({
      select: () => ({
        eq: (_column: string, userId: string) => {
          const result = gate.then(() => ({ error: null, data: accounts[userId]?.[table] }));
          return Object.assign(result, { maybeSingle: () => result, order: () => result });
        }
      })
    })
  };
}
