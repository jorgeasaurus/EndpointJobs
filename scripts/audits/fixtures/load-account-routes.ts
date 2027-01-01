import { importWithStubs } from "../harness-bundle";

const session = new URL("./stubs/account-route-session.ts", import.meta.url);

/** The account and saved-board routes, with the session, admin client and feed replaced by one stub. */
export const accountRoutes = importWithStubs<typeof import("./account-routes")>(
  new URL("./account-routes.ts", import.meta.url),
  {
    "@/lib/account/require-user": session,
    "@/lib/supabase/admin": session,
    "@/lib/published-jobs-feed": session,
    // The real NextResponse. The `next/server` index also loads a user agent parser that needs CommonJS.
    "next/server": new URL("../../../node_modules/next/dist/server/web/spec-extension/response.js", import.meta.url)
  }
);
