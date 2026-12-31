import { requireAccountUser } from "@/lib/account/require-user";
import { errorResponse } from "@/lib/account/route";

const noStore = { "cache-control": "no-store" };

export async function GET() {
  const session = await requireAccountUser();
  if (!session) return errorResponse(401, "Sign in required");

  const { supabase, user } = session;
  const [profile, preferences, savedJobs, jobViews] = await Promise.all([
    supabase.from("profiles").select("id, email, created_at, privacy_version_accepted").eq("id", user.id)
      .maybeSingle(),
    supabase.from("user_preferences").select("filters, schema_version, updated_at").eq("user_id", user.id)
      .maybeSingle(),
    supabase.from("saved_jobs").select("job_id, job_snapshot, saved_at").eq("user_id", user.id),
    supabase.from("job_views").select("job_id, first_viewed_at, last_viewed_at, view_count").eq("user_id", user.id)
  ]);
  if ([profile, preferences, savedJobs, jobViews].some(({ error }) => error)) {
    return errorResponse(500, "Account export could not be generated", noStore);
  }

  const document = {
    exportedAt: new Date().toISOString(),
    profile: profile.data,
    preferences: preferences.data,
    savedJobs: savedJobs.data ?? [],
    jobViews: jobViews.data ?? []
  };
  return new Response(JSON.stringify(document, null, 2), {
    headers: {
      ...noStore,
      "content-disposition": "attachment; filename=\"endpoint-jobs-account.json\"",
      "content-type": "application/json; charset=utf-8"
    }
  });
}
