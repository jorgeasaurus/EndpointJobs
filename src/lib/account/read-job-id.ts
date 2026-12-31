import { z } from "zod";

const jobBody = z.object({ jobId: z.string() });

/** The `jobId` string from a JSON request body, or "" when the body has none. */
export async function readJobId(request: Request) {
  const body = jobBody.safeParse(await request.json().catch(() => null));
  return body.data?.jobId ?? "";
}
