import type { Job } from "@/types/job";

export const platformChipFixtureId = "e2e-platform-chip-fixture";

const dayMs = 24 * 60 * 60 * 1000;

export function createPlatformChipFixture(now = new Date()): Job {
  const summary = "Fixture listing for Windows and macOS platform chips.";
  const description = [
    "Maintain endpoint configuration for this fixture listing, including enrollment, policy, and application delivery across the Windows and macOS fleets. This paragraph is long enough for the expanded description panel to render next to the platform chips.",
    "- Confirm Windows device compliance for the fixture fleet.",
    "- Confirm macOS device compliance for the fixture fleet."
  ].join("\n\n");

  return {
    id: platformChipFixtureId,
    title: "Platform chip alignment fixture",
    company: "Endpoint Jobs Fixture",
    location: "Seattle, WA",
    workplace: "Remote",
    postedAt: new Date(now.getTime() + 365 * dayMs).toISOString(),
    fetchedAt: now.toISOString(),
    staleAfter: new Date(now.getTime() + 90 * dayMs).toISOString(),
    source: "Greenhouse",
    sourceUrl: "https://example.com/e2e/platform-chip-fixture",
    applyUrl: "https://example.com/e2e/platform-chip-fixture/apply",
    attributionLabel: "Fixture listing",
    termsProfile: "public-api",
    summary,
    description,
    tags: ["Windows", "macOS"],
    matchReasons: ["Digital workplace", "Windows platform", "macOS platform"],
    tools: ["Intune"],
    platforms: ["Windows", "macOS", "Linux", "iOS", "Android"],
    roleFamily: "Endpoint Engineering",
    seniority: "Mid",
    employmentType: "Full-time"
  };
}

/** A second listing, so specs that need two jobs still pass after the bundled sample jobs expire. */
function createCompanionFixture(now: Date): Job {
  return {
    ...createPlatformChipFixture(now),
    id: "e2e-companion-fixture",
    title: "Companion fixture listing",
    location: "Austin, TX",
    workplace: "On-site",
    // A day older than the platform chip listing, which stays first.
    postedAt: new Date(now.getTime() + 364 * dayMs).toISOString(),
    sourceUrl: "https://example.com/e2e/companion-fixture",
    applyUrl: "https://example.com/e2e/companion-fixture/apply",
    tools: ["Jamf"],
    seniority: "Senior"
  };
}

const productionPhases = new Set(["phase-production-build", "phase-production-server"]);

export function platformChipFixturesEnabled() {
  // Production renders keep NODE_ENV=production. `next build` also sets
  // NEXT_PHASE, so a development NODE_ENV during the build still cannot
  // bake these listings into the static site. Opt in with E2E_FIXTURES=1.
  return process.env.NODE_ENV !== "production"
    && !productionPhases.has(process.env.NEXT_PHASE ?? "")
    && process.env.E2E_FIXTURES === "1";
}

export function seedPlatformChipFixture(jobs: readonly Job[], now = new Date()): Job[] {
  const isSeeded = jobs.some((job) => job.id === platformChipFixtureId);
  if (!platformChipFixturesEnabled() || isSeeded) return [...jobs];
  return [createPlatformChipFixture(now), createCompanionFixture(now), ...jobs];
}
