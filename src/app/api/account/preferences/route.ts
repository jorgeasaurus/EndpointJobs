import { decodePreferences, preferenceRow } from "@/lib/account/preferences";
import { accountWriteRoute, errorResponse } from "@/lib/account/route";

// The body is the encoded preferences record the board saves. Unknown keys are
// dropped and missing ones take their defaults, so `{}` stores the defaults.
export const PUT = accountWriteRoute({ requireJson: true }, async ({ supabase, user }, request) => {
  const preferences = decodePreferences(await request.json().catch(() => null));
  if (!preferences) return errorResponse(400, "Preferences must be a JSON object");

  const { error } = await supabase
    .from("user_preferences")
    .upsert(preferenceRow(user.id, preferences, new Date().toISOString()), { onConflict: "user_id" });
  return error ? errorResponse(500, "Preferences could not be saved") : Response.json({ saved: true });
});
