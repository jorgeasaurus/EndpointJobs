import { splitFixtureIds } from "@/lib/auth/dev-auth-fixture";

/** Saved boards belong to one user, so no answer may be stored in a shared cache. */
export const privateHeaders = { "Cache-Control": "private, no-store" };

/** Saved IDs from the dev-only `e2e-saved` parameter, so harnesses can run without a session. */
export function readE2eSavedIds(value: string | null, fixturesEnabled: boolean): ReadonlySet<string> | null {
  return fixturesEnabled && value !== null ? new Set(splitFixtureIds(value)) : null;
}
