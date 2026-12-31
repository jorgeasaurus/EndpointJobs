import { requireAccountUser } from "@/lib/account/require-user";
import { errorResponse } from "@/lib/account/route";
import { privateHeaders, readE2eSavedIds } from "@/lib/account/saved-board";
import { jobIdsFromRows } from "@/lib/account/store";
import { platformChipFixturesEnabled } from "@/lib/platform-chip-fixture";

type SavedIds =
  | { kind: "ids"; ids: ReadonlySet<string> }
  | { kind: "refused"; response: Response };

export async function savedIdsForRequest(parameters: URLSearchParams): Promise<SavedIds> {
  const fixtureIds = readE2eSavedIds(parameters.get("e2e-saved"), platformChipFixturesEnabled());
  if (fixtureIds) return { kind: "ids", ids: fixtureIds };

  const session = await requireAccountUser();
  if (!session) return refused(401, "Sign in required");

  const { supabase, user } = session;
  const { data, error } = await supabase.from("saved_jobs").select("job_id").eq("user_id", user.id);
  return error
    ? refused(500, "Saved jobs could not be loaded")
    : { kind: "ids", ids: new Set(jobIdsFromRows(data)) };
}

function refused(status: number, error: string): SavedIds {
  return { kind: "refused", response: errorResponse(status, error, privateHeaders) };
}
