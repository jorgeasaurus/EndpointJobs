import { readJobId } from "@/lib/account/read-job-id";
import { savedJobSnapshot } from "@/lib/account/records";
import { accountWriteRoute, errorResponse } from "@/lib/account/route";
import { findActiveJob } from "@/lib/jobs-api";
import { getPublishedJobsFeed } from "@/lib/published-jobs-feed";

export const POST = accountWriteRoute({ requireJson: true }, async ({ supabase, user }, request) => {
  const job = findActiveJob(await getPublishedJobsFeed(), await readJobId(request));
  if (!job) return errorResponse(404, "Job not found");

  const { error } = await supabase.from("saved_jobs").upsert({
    user_id: user.id,
    job_id: job.id,
    job_snapshot: savedJobSnapshot(job),
    saved_at: new Date().toISOString()
  }, { onConflict: "user_id,job_id" });
  return error ? errorResponse(500, "Job could not be saved") : Response.json({ saved: true });
});

export const DELETE = accountWriteRoute({ requireJson: false }, async ({ supabase, user }, request) => {
  const jobId = new URL(request.url).searchParams.get("jobId");
  if (!jobId) return errorResponse(400, "Job id required");

  const { error } = await supabase.from("saved_jobs").delete().eq("user_id", user.id).eq("job_id", jobId);
  return error ? errorResponse(500, "Job could not be removed") : Response.json({ saved: false });
});
