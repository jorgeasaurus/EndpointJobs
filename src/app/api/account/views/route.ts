import { readJobId } from "@/lib/account/read-job-id";
import { requireAccountUser } from "@/lib/account/require-user";
import { rejectCrossOriginMutation } from "@/lib/auth/same-origin";

export async function POST(request: Request) {
  const rejected = rejectCrossOriginMutation(request, { requireJson: true });
  if (rejected) return rejected;

  const session = await requireAccountUser();
  if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });

  const jobId = await readJobId(request);
  if (!jobId) return Response.json({ error: "Job id required" }, { status: 400 });

  // record_job_view takes the user from auth.uid(), so a session records only its own views.
  const { error } = await session.supabase.rpc("record_job_view", { p_job_id: jobId });
  if (error) return Response.json({ error: "View could not be recorded" }, { status: 500 });
  return Response.json({ recorded: true });
}

export async function DELETE(request: Request) {
  const rejected = rejectCrossOriginMutation(request);
  if (rejected) return rejected;

  const session = await requireAccountUser();
  if (!session) {
    return Response.json({ error: "Sign in required" }, { status: 401 });
  }

  const { error } = await session.supabase.from("job_views").delete().eq("user_id", session.user.id);
  if (error) {
    return Response.json({ error: "View history could not be cleared" }, { status: 500 });
  }

  return Response.json({ cleared: true });
}
