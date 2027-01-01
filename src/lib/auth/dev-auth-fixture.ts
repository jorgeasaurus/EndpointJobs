import { noAccount, type DevAccountFixture, type SignInSession } from "./session";

const fixtureEmail = "jorgesuarez@gmail.com";

/** Dev-only session stand-in for screenshots and harnesses. Production passes enabled=false. */
export function devAuthFixture(search: string, enabled: boolean): SignInSession | null {
  if (!enabled) return null;
  const params = new URLSearchParams(search);
  switch (params.get("e2e-auth")) {
    case "in": {
      const email = params.get("e2e-email")?.trim() || fixtureEmail;
      const account = { kind: "fixture", userId: "e2e-user", email, fixture: accountFixture(params) } as const;
      return { configured: true, account };
    }
    case "out":
      return { configured: true, account: noAccount };
    case "off":
      return { configured: false, account: noAccount };
    case null:
    default:
      return null;
  }
}

/** Only the `e2e-*` params count, so `savedOnly=1` in a shared URL is ignored. */
function accountFixture(params: URLSearchParams): DevAccountFixture {
  return {
    savedIds: splitFixtureIds(params.get("e2e-saved")),
    viewedIds: splitFixtureIds(params.get("e2e-viewed")),
    hideViewed: params.get("e2e-hide-viewed") === "1",
    savedOnly: params.get("e2e-saved-only") === "1"
  };
}

export function splitFixtureIds(value: string | null) {
  return (value ?? "").split(",").map((item) => item.trim()).filter(Boolean);
}
