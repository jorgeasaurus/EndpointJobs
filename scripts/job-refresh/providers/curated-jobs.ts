import type { Job, Workplace } from "../../../src/types/job";
import { toEmployerJob } from "../employer-snapshot";
import type { ProviderAdapter } from "../provider";
import { buildStableJobId, formatProviderError, normalizeSearchText, stripHtml, toEndpointJob } from "../shared";
import { linkedinCuratedListings, type LinkedInCuratedListing } from "./curated-linkedin-jobs";

export type CuratedAvailabilityCheck = { requiredText: readonly [string, ...string[]] };

type CuratedJob = CuratedAvailabilityCheck & {
  title: string;
  company: string;
  location: string;
  workplace: Workplace;
  postedAt: string;
  sourceUrl: string;
  availabilityUrl?: string;
  description: string;
  tags: readonly string[];
  salary?: Job["salary"];
} & (
  /** Published only while its source confirms it, and each confirmation renews it. */
  | { kind: "live"; expiresAt?: string }
  /** Kept when the source cannot be checked, until it goes stale. */
  | { kind: "reviewed" }
);

type AvailabilityResult =
  | { status: "available" }
  | { status: "unavailable"; reason: string }
  | { status: "unknown"; reason: string };

const unavailableText = [
  "job is no longer available",
  "job no longer available",
  "position is no longer available",
  "this position has been filled",
  "this job has expired",
  "this job posting has expired",
  "no longer accepting applications"
];

const curatedJobs: [CuratedJob, ...CuratedJob[]] = [
  {
    kind: "reviewed",
    title: "Software Packaging Engineer",
    company: "NinjaOne",
    location: "United States",
    workplace: "Remote",
    postedAt: "2026-07-12",
    sourceUrl: "https://jobs.jobvite.com/ninjaone/job/oKCZzfwE",
    salary: { min: 120000, max: 150000, currency: "USD", label: "$120k-$150k" },
    tags: ["Software Packaging", "RMM", "SCCM", "Intune", "PowerShell"],
    requiredText: ["Software Packaging Engineer", "NinjaOne"],
    description: [
      "Build production-ready third-party software packages and endpoint automation for NinjaOne's automated patching platform.",
      "- Analyze MSI, EXE, and custom installers for silent installation, upgrade behavior, and OS compatibility.",
      "- Develop endpoint scripts that download, install, upgrade, and verify applications across Windows, macOS, and Linux.",
      "- Define packaging standards and respond to vulnerabilities, vendor changes, and automation failures.",
      "- Requires software packaging experience with RMM, SCCM, Intune, or similar endpoint management platforms and strong PowerShell skills.",
      "- Remote within supported US states; published compensation is $120,000-$150,000 for listed states."
    ].join("\n")
  },
  {
    kind: "reviewed",
    title: "EUC Engineer – Endpoint Management (f/m/d)",
    company: "Greentube GmbH",
    location: "Vienna",
    workplace: "Hybrid",
    postedAt: "2026-06-05",
    sourceUrl: "https://careers.greentube.com/EUC-Engineer-Endpoint-Management-fmd-eng-j624.html",
    salary: { min: 60000, currency: "EUR", label: "EUR 60k gross/year" },
    tags: ["Presence / Mobile", "Windows 365", "Zero Trust", "ServiceNow"],
    requiredText: ["EUC Engineer", "Greentube GmbH"],
    description: [
      "As an EUC Engineer - Endpoint Management, this role plays a key part in delivering a secure, scalable, and modern workplace experience across the business. Working closely with Infrastructure, Security, and Identity teams, this position drives innovation across endpoint management while helping shape the future of Greentube's Microsoft-based workplace environment.",
      "Your tasks",
      "- Design, implement, and continuously enhance endpoint management solutions using Microsoft Intune across Windows, macOS, iOS, and Android devices.",
      "- Lead and optimize Windows Autopilot onboarding processes to improve the device lifecycle experience from deployment through retirement.",
      "- Drive endpoint update and patch management strategies through Windows Autopatch and update ring configurations.",
      "- Support and further develop Windows 365 Cloud PC environments across physical and virtual endpoints.",
      "- Strengthen Zero Trust initiatives, including BitLocker, Conditional Access, compliance-driven access, Entra Private Access, Entra Internet Access, and Global Secure Access.",
      "- Operate within ITIL and change management frameworks using ServiceNow while maintaining technical documentation and operational runbooks.",
      "- Automate operational processes to reduce manual effort and improve endpoint estate efficiency.",
      "Your profile",
      "- Strong hands-on experience managing enterprise endpoint environments using Microsoft Intune and Windows Autopilot.",
      "- Solid understanding of Microsoft Entra ID and modern device management concepts within security-focused environments.",
      "- Experience supporting Windows, macOS, iOS, and Android devices at scale.",
      "- Strong troubleshooting skills for remote and physical device issues.",
      "- Experience with PowerShell, Microsoft Graph API, Ansible, or similar automation is an advantage.",
      "- Exposure to Microsoft Defender for Endpoint, Azure Virtual Desktop, Citrix DaaS, BeyondTrust EPM, Robopack, Nexthink, or relevant Microsoft certifications is a plus.",
      "Compensation",
      "- Published base salary is 60.000 EUR gross/year, paid in 14 salaries."
    ].join("\n")
  },
  {
    kind: "live",
    title: "Senior Desktop Engineer",
    company: "Ropes & Gray",
    location: "Boston, MA; New York, NY",
    workplace: "Hybrid",
    postedAt: "2026-08-07T04:00:00.000Z",
    expiresAt: "2027-08-07T04:00:00.000Z",
    sourceUrl: "https://careers-ropesgray.icims.com/jobs/9281/senior-desktop-engineer/job?in_iframe=1",
    salary: { min: 134700, max: 222350, currency: "USD", label: "$134,700-$222,350/year; varies by location" },
    tags: ["Endpoint", "Intune", "Windows", "PowerShell"],
    requiredText: ["Senior Desktop Engineer", "Ropes & Gray", "Intune"],
    description: "Manage enterprise desktop systems and the endpoint lifecycle, including enrollment, compliance, updates, and retirement. Configure Intune profiles, Group Policy, and security baselines; automate administration and reporting with PowerShell. Monitor device health and resolve complex desktop and application issues as a Tier 3 escalation resource. Hybrid in Boston or New York. Published salary ranges are $134,700-$205,450 in Boston and $145,800-$222,350 in New York."
  },
  {
    kind: "live",
    title: "Sr. Consultant, Professional Services (Microsoft Security)",
    company: "Softchoice",
    location: "Chicago, IL; Denver, CO; Florida; Texas",
    workplace: "Unknown",
    postedAt: "2026-09-19T02:00:00.000Z",
    sourceUrl: "https://careers.softchoice.com/job/Chicago-Sr_-Consultant%2C-Professional-Services-%28Microsoft-Security%29-IL-60290/603794317/",
    salary: { min: 110960, max: 138700, currency: "USD", label: "$110,960-$138,700/year in Florida and Denver" },
    tags: ["Endpoint Security", "Microsoft Defender", "Identity"],
    requiredText: ["Sr. Consultant", "Softchoice", "workplace endpoint security"],
    description: "Advise enterprise and public-sector clients on Microsoft identity and workplace endpoint security. Implement security configurations, migrations, and policies using Microsoft 365 Defender, Defender for Cloud, and Sentinel. Guide customers through technical decisions and mentor other consultants and engineers. Locations include Chicago, Denver, Florida, and Texas. The published Florida and Denver base range is $110,960-$138,700 with a 14% target incentive; other locations may differ."
  },
  {
    kind: "live",
    title: "Information Technology Programmer Analyst 12 (Endpoint & User Management)",
    company: "State of Michigan",
    location: "Dimondale, MI",
    workplace: "Hybrid",
    postedAt: "2026-10-06",
    expiresAt: "2026-10-21T03:59:00.000Z",
    sourceUrl: "https://www.governmentjobs.com/jobs/5506606-0/information-technology-programmer-analyst-12-endpoint-user-management",
    tags: ["Endpoint", "User Management", "Microsoft 365"],
    requiredText: ["Information Technology Programmer Analyst 12", "State of Michigan", "Endpoint"],
    description: "Administer statewide enterprise infrastructure, including computer management platforms, account services, Microsoft 365, DNS, and virtualization. Monitor core services and provide third- and fourth-tier incident support for technology staff. Participate in infrastructure projects affecting state accounts and devices. Hybrid in Dimondale with two days on-site and three remote days per week; applicants must reside in Michigan or relocate. Permanent full-time, $34.45-$49.53 per hour. Applications close October 20, 2026 at 11:59 PM Eastern."
  },
  {
    kind: "live",
    title: "Partner 18, IT Engineer, San Francisco/Menlo Park",
    company: "Andreessen Horowitz",
    location: "San Francisco, CA; Menlo Park, CA",
    workplace: "Hybrid",
    postedAt: "2026-06-04T00:31:40.000Z",
    sourceUrl: "https://a16z.com/about/jobs/?gh_jid=7763203003",
    availabilityUrl: "https://boards-api.greenhouse.io/v1/boards/a16z/jobs/7763203003",
    salary: { min: 189000, max: 221000, currency: "USD", label: "$189,000-$221,000/year" },
    tags: ["Endpoint", "Jamf", "Kandji", "Intune"],
    requiredText: ["Partner 18, IT Engineer", "Andreessen Horowitz", "Intune"],
    description: "Build and operate the firm's IT infrastructure and SaaS platforms. Manage endpoint, identity, and access tooling with Jamf, Kandji, Okta, and Intune; lead systems projects and automation work. Serve as an escalation resource for complex incidents and executive technology needs. Requires client platform engineering experience. Work from the San Francisco or Menlo Park office four days per week, with occasional travel between offices. The published base salary range is $189,000-$221,000, with additional carry and discretionary bonus eligibility."
  },
  {
    kind: "live",
    title: "Director, IT",
    company: "Life360",
    location: "United States",
    workplace: "Remote",
    postedAt: "2026-07-16T16:34:29.000Z",
    sourceUrl: "https://job-boards.greenhouse.io/life360/jobs/8636922002",
    salary: { min: 167000, max: 245000, currency: "USD", label: "$167,000-$245,000/year" },
    tags: ["Endpoint Management", "Jamf", "IT Leadership"],
    requiredText: ["Director, IT", "Life360", "endpoint management"],
    description: "Lead IT operations and engineering for a distributed workforce, including enterprise identity, endpoint management, infrastructure, collaboration, and employee services. Set technical roadmaps, develop the team, and own service standards, vendor relationships, and budgets. Partner with Security on access controls and compliance while expanding automation. Requires 15 years of IT experience and seven to eight years of senior leadership. Remote within the United States; the published salary range is $167,000-$245,000 and varies by geographic tier."
  },
  {
    kind: "live",
    title: "Senior IT Support Engineer",
    company: "MrBeast",
    location: "Chicago, IL",
    workplace: "Hybrid",
    postedAt: "2026-06-02T16:49:00.000Z",
    sourceUrl: "https://job-boards.greenhouse.io/mrbeastyoutube/jobs/6011407004",
    salary: { min: 91000, max: 114000, currency: "USD", label: "$91,000-$114,000 base/year; $100,000-$125,000 total" },
    tags: ["Endpoint", "macOS", "Windows", "FleetDM", "Munki", "Intune"],
    requiredText: ["Senior IT Support Engineer", "Beast Industries", "FleetDM"],
    description: "Own identity and access operations and support Feastables' Chicago office. Administer Okta, Google Workspace, and SaaS integrations; lead endpoint rollouts, security deployments, and hardware refreshes. Manage Mac devices with FleetDM and Munki and support Windows endpoints and executive technology needs. Requires five years of IT experience and two years focused on identity. On-site four days per week with Fridays remote. Published base salary is $91,000-$114,000, with target total compensation of $100,000-$125,000."
  },
  ...linkedinCuratedListings.map(toLinkedInCuratedJob)
] satisfies [CuratedJob, ...CuratedJob[]];

function toLinkedInCuratedJob(listing: LinkedInCuratedListing): CuratedJob {
  const { title, company, location, workplace, postedAt, tags } = listing;
  return {
    kind: "reviewed",
    title,
    company,
    location,
    workplace,
    postedAt,
    sourceUrl: `https://www.linkedin.com/jobs/view/${listing.linkedInId}`,
    tags,
    requiredText: listing.requiredText ?? [title, company],
    description: [
      `${workplace} ${title} listing at ${company} in ${location}.`,
      `The title places this role in the ${listing.family} family.`,
      "Full-time. Source: the LinkedIn posting."
    ].join("\n")
  };
}

export const curatedJobProvider = {
  id: "curated",
  displayName: "Curated Jobs",
  defaultUrl: curatedJobs[0].sourceUrl,
  reserveFeedSlots: true,
  fetchJobs: ({ fetchedAt }) => Promise.all(curatedJobs.map((job) => fetchCuratedJob(job, fetchedAt)))
} as const satisfies ProviderAdapter<"curated">;

async function fetchCuratedJob(job: CuratedJob, fetchedAt: Date) {
  const availability = await checkCuratedJobAvailability(job);
  if (availability.status === "available") return normalizeCuratedJob(job, fetchedAt);
  const keep = availability.status === "unknown" && job.kind === "reviewed";
  console.warn(`${keep ? "Keeping" : "Skipping"} curated job ${job.title}: ${availability.reason}`);
  return keep ? normalizeCuratedJob(job, fetchedAt) : null;
}

async function checkCuratedJobAvailability(job: CuratedJob): Promise<AvailabilityResult> {
  try {
    const response = await fetch(job.availabilityUrl ?? job.sourceUrl, {
      headers: {
        accept: "text/html,application/xhtml+xml,text/plain,*/*",
        "user-agent": "EndpointJobs/1.0 (+https://github.com/)"
      },
      signal: AbortSignal.timeout(10_000)
    });
    return classifyCuratedHttpStatus(response.status, response.ok)
      ?? evaluateCuratedAvailability(job, await response.text());
  } catch (error) {
    return { status: "unknown", reason: `availability check failed: ${formatProviderError(error)}` };
  }
}

export function classifyCuratedHttpStatus(status: number, ok: boolean): AvailabilityResult | undefined {
  if (status === 404 || status === 410) return { status: "unavailable", reason: `source returned ${status}` };
  return ok ? undefined : { status: "unknown", reason: `availability check returned ${status}` };
}

export function evaluateCuratedAvailability(
  { requiredText }: CuratedAvailabilityCheck,
  body: string
): AvailabilityResult {
  const text = normalizeSearchText(stripHtml(body));
  const closed = unavailableText.find((phrase) => text.includes(phrase));
  if (closed) return { status: "unavailable", reason: `source contained "${closed}"` };
  const missing = requiredText.find((phrase) => !text.includes(normalizeSearchText(phrase)));
  if (missing) return { status: "unavailable", reason: `source no longer contains "${missing}"` };
  return { status: "available" };
}

function normalizeCuratedJob(job: CuratedJob, fetchedAt: Date) {
  const { title, company, location, workplace, postedAt, sourceUrl, description, salary } = job;
  const candidate = {
    id: buildStableJobId("curated", company, title, sourceUrl),
    title,
    company,
    location,
    workplace,
    postedAt,
    fetchedAt,
    source: "Curated Jobs",
    sourceUrl,
    attributionLabel: company,
    termsProfile: "seed" as const,
    description,
    salary: salary && { ...salary, currencySource: "source" as const },
    sourceTags: ["Curated", ...job.tags],
    employmentType: "Full-time"
  };
  switch (job.kind) {
    case "live": return toEmployerJob(candidate, fetchedAt, job.expiresAt);
    case "reviewed": return toEndpointJob(candidate);
  }
}
