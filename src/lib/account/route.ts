import { requireAccountUser } from "@/lib/account/require-user";
import { rejectCrossOriginMutation } from "@/lib/auth/same-origin";

type AccountSession = NonNullable<Awaited<ReturnType<typeof requireAccountUser>>>;

/**
 * A route that writes for the signed-in user. A request from another origin is
 * rejected before the session is read, and a signed-out one before `write` runs.
 */
export function accountWriteRoute(
  guard: { requireJson: boolean },
  write: (session: AccountSession, request: Request) => Promise<Response>
) {
  return async (request: Request) => {
    const rejected = rejectCrossOriginMutation(request, guard);
    if (rejected) return rejected;
    const session = await requireAccountUser();
    return session ? write(session, request) : errorResponse(401, "Sign in required");
  };
}

export function errorResponse(status: number, error: string, headers?: Record<string, string>) {
  return Response.json({ error }, { status, headers });
}
