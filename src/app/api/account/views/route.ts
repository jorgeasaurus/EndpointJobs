import { readJobId } from "@/lib/account/read-job-id";
import { accountWriteRoute, errorResponse } from "@/lib/account/route";

export const POST = accountWriteRoute({ requireJson: true }, async ({ supabase }, request) => {
  const jobId = await readJobId(request);
  if (!jobId) return errorResponse(400, "Job id required");

  // record_job_view takes the user from auth.uid(), so a session records only its own views.
  const { error } = await supabase.rpc("record_job_view", { p_job_id: jobId });
  return error ? errorResponse(500, "View could not be recorded") : Response.json({ recorded: true });
});

export const DELETE = accountWriteRoute({ requireJson: false }, async ({ supabase, user }) => {
  const { error } = await supabase.from("job_views").delete().eq("user_id", user.id);
  return error ? errorResponse(500, "View history could not be cleared") : Response.json({ cleared: true });
});
