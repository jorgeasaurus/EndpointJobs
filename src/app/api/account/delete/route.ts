import { NextResponse } from "next/server";
import { z } from "zod";

import { deletionConfirmed } from "@/lib/account/records";
import { accountWriteRoute, errorResponse } from "@/lib/account/route";
import { expireAuthCookies } from "@/lib/auth/sign-out-navigation";
import { createAdminClient } from "@/lib/supabase/admin";

const deleteBody = z.object({ confirmation: z.unknown() });

export const POST = accountWriteRoute({ requireJson: true }, async ({ supabase, user }, request) => {
  const body = deleteBody.safeParse(await request.json().catch(() => null));
  if (!deletionConfirmed(body.data?.confirmation)) return errorResponse(400, "Confirmation required");

  try {
    const { error } = await createAdminClient().auth.admin.deleteUser(user.id);
    if (error) return errorResponse(500, "Account could not be deleted");
  } catch {
    return errorResponse(503, "Account deletion is not configured");
  }

  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // The auth user is already gone, so the local revoke can fail. The cookies
    // are expired on this response either way.
  }

  const response = NextResponse.json({ deleted: true });
  expireAuthCookies(request, response);
  return response;
});
