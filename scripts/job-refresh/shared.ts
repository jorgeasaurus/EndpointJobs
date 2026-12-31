import { z } from "zod";

import type { Job, RoleFamily, Seniority, TermsProfile, Workplace } from "../../src/types/job";
import { findPostedAtEvidence } from "../../src/lib/jobs";
import { hasExplicitOnsiteWorkplace } from "../../src/lib/workplace";
import { resolveJobMapLocation } from "./map-location";
import { addDays, parseDateLike } from "./posting-dates";
import { cleanText, cleanUrl, normalizeDescription, normalizeSearchText, stripHtml, summarize } from "./posting-text";
import {
  deriveMatchReasons,
  derivePlatforms,
  deriveTools,
  inferEmploymentType,
  inferRoleFamily,
  inferSeniority,
  inferWorkplace,
  isEndpointRelevant
} from "./posting-traits";
import { getJobStaleDays } from "./refresh-env";
import { classifyVisaSponsorship } from "./visa-sponsorship";

export * from "./posting-dates";
export * from "./posting-identity";
export * from "./posting-salary";
export * from "./posting-text";
export * from "./posting-traits";
export * from "./refresh-env";

// The published description is clipped, but sponsorship claims can sit past the cut.
// JSON.stringify skips symbol keys, so the full text never reaches the feed.
const sponsorshipDescription = Symbol("sponsorshipDescription");
type JobWithSponsorshipDescription = Job & { [sponsorshipDescription]?: string };

/** When a listing stops being current. `at` is the source's own closing date. */
export type Lifetime =
  /** Stale a fixed period after publication. */
  | { kind: "posted" }
  /** The source only lists open roles, so each refresh renews it. */
  | { kind: "fetched" }
  /** The closing date wins, and the source keeps it listed until then. Without one this is `posted`. */
  | { kind: "listed"; at: string | undefined }
  /** Like `listed`, but the source also returns closed roles, which are dropped. */
  | { kind: "closes"; at: string | undefined }
  /** Dropped at its closing date or a fixed period after `from`, whichever comes first. */
  | { kind: "capped"; at: string | undefined; from: "posted" | "fetched" };

export type JobCandidate = {
  id: string;
  title: string;
  company: string;
  location?: string;
  workplace?: Workplace;
  postedAt?: string;
  fetchedAt: Date;
  /** `posted` unless set. */
  lifetime?: Lifetime;
  source: string;
  sourceUrl: string | undefined;
  applyUrl?: string;
  attributionLabel: string;
  termsProfile: TermsProfile;
  description?: string;
  // Already-decoded provider text must not be parsed as HTML again.
  descriptionFormat?: "html" | "text";
  sourceTags?: Array<string | undefined>;
  postedAtEvidence?: string;
  haystackParts?: unknown[];
  // Provider search evidence can admit a listing but must not supply published metadata.
  relevanceOnlyParts?: string[];
  salary?: Job["salary"];
  roleFamily?: RoleFamily;
  seniority?: Seniority;
  employmentType?: string;
};

export function toEndpointJob(candidate: JobCandidate): Job | null {
  const title = cleanText(candidate.title);
  const company = cleanText(candidate.company);
  const sourceUrl = cleanUrl(candidate.sourceUrl);
  if (!title || !company || !sourceUrl) return null;

  const { location, sourceTags, description, haystack, relevanceHaystack } = readPosting(candidate);
  if (!isEndpointRelevant(relevanceHaystack, title, deriveTools(relevanceHaystack))) return null;

  const { fetchedAt, postedAt, staleAfter, expiresAt, isOver } = readDates(candidate);
  if (isOver) return null;

  const role = describeRole(candidate, haystack);
  const mapLocation = resolveJobMapLocation(location);
  const postedAtEvidence = findPostedAtEvidence([candidate.postedAtEvidence, candidate.postedAt, ...sourceTags]);
  const job: JobWithSponsorshipDescription = {
    id: candidate.id,
    title,
    company,
    location,
    ...(mapLocation ? { mapLocation } : {}),
    workplace: role.workplace,
    postedAt,
    ...(postedAtEvidence ? { postedAtEvidence } : {}),
    fetchedAt,
    staleAfter,
    expiresAt,
    source: candidate.source,
    sourceUrl,
    applyUrl: cleanUrl(candidate.applyUrl) ?? sourceUrl,
    attributionLabel: candidate.attributionLabel,
    termsProfile: candidate.termsProfile,
    summary: summarize(description),
    description: normalizeDescription(description, "text"),
    visaSponsorship: classifyVisaSponsorship(description, sourceUrl),
    tags: [...new Set([...role.platforms, ...role.tools, ...sourceTags])].slice(0, 12),
    matchReasons: role.matchReasons,
    tools: role.tools,
    platforms: role.platforms,
    roleFamily: role.roleFamily,
    seniority: role.seniority,
    employmentType: role.employmentType,
    ...(candidate.salary ? { salary: candidate.salary } : {}),
    [sponsorshipDescription]: description
  };
  return job;
}

function readPosting({
  title,
  company,
  location,
  description: source = "",
  descriptionFormat,
  sourceTags = [],
  haystackParts = [],
  relevanceOnlyParts = []
}: JobCandidate) {
  const tags = sourceTags.map(cleanText).filter(Boolean);
  const description = descriptionFormat === "text" ? source : stripHtml(source);
  const names = [title, company, location].map(cleanText);
  const haystack = normalizeSearchText([...names, ...haystackParts, tags.join(" "), description].join(" "));
  return {
    location: cleanText(location) || "Unknown",
    sourceTags: tags,
    description,
    haystack,
    relevanceHaystack: normalizeSearchText([haystack, ...relevanceOnlyParts].join(" "))
  };
}

/** What the source states about the role, with the posting's wording filling the gaps. */
function describeRole(candidate: JobCandidate, haystack: string) {
  const tools = deriveTools(haystack);
  const platforms = derivePlatforms(haystack);
  const statedWorkplace = hasExplicitOnsiteWorkplace(haystack) ? "On-site" : candidate.workplace;
  return {
    tools,
    platforms,
    workplace: statedWorkplace ?? inferWorkplace(cleanText(candidate.location), haystack),
    matchReasons: deriveMatchReasons(haystack, tools, platforms),
    roleFamily: candidate.roleFamily ?? inferRoleFamily(haystack, tools, platforms),
    seniority: candidate.seniority ?? inferSeniority(haystack, cleanText(candidate.title)),
    employmentType: cleanText(candidate.employmentType) || inferEmploymentType(haystack)
  };
}

function readDates({ lifetime = { kind: "posted" }, ...candidate }: JobCandidate) {
  const fetchedAt = candidate.fetchedAt.toISOString();
  const postedAt = parseDateLike(candidate.postedAt) ?? fetchedAt;
  const { staleAfter, expiresAt = staleAfter, isOver } = readLifetime(lifetime, postedAt, fetchedAt);
  return { fetchedAt, postedAt, staleAfter, expiresAt, isOver };
}

type End = {
  staleAfter: string;
  /** The source's closing date, when it is later than that. */
  expiresAt?: string;
  isOver?: boolean;
};

function readLifetime(lifetime: Lifetime, postedAt: string, fetchedAt: string): End {
  switch (lifetime.kind) {
    case "posted": return { staleAfter: periodAfter(postedAt) };
    case "fetched": return { staleAfter: periodAfter(fetchedAt) };
    case "listed": return { staleAfter: lifetime.at ?? periodAfter(postedAt) };
    case "closes": return lifetime.at === undefined
      ? { staleAfter: periodAfter(postedAt) }
      : { staleAfter: lifetime.at, isOver: !isBefore(fetchedAt, lifetime.at) };
    case "capped": {
      const end = capAt(lifetime.at, periodAfter(lifetime.from === "posted" ? postedAt : fetchedAt));
      return { ...end, isOver: !isBefore(fetchedAt, end.staleAfter) };
    }
  }
}

function capAt(expiresAt: string | undefined, periodEnd: string) {
  return { staleAfter: expiresAt && isBefore(expiresAt, periodEnd) ? expiresAt : periodEnd, expiresAt };
}

function periodAfter(start: string) {
  return addDays(new Date(start), getJobStaleDays()).toISOString();
}

/** Compares instants, because the ISO text of a year above 9999 sorts before this year's. */
function isBefore(first: string, second: string) {
  return new Date(first) < new Date(second);
}

export function getSponsorshipClassificationDescription(job: Job) {
  const withDescription: JobWithSponsorshipDescription = job;
  return withDescription[sponsorshipDescription] ?? job.description ?? "";
}

const thrownMessage = z.object({ message: z.string().regex(/\S/) }).transform(({ message }) => message);

/** Runs in the catch blocks that skip a failed provider, so it always returns text and never throws. */
export function formatProviderError(error: unknown): string {
  if (error instanceof Error) return error.message.trim() || error.name || "Error";
  if (typeof error !== "object") return String(error);
  return thrownMessage.safeParse(error).data ?? describeObject(error);
}

function describeObject(value: object | null) {
  const typeName = Object.prototype.toString.call(value);
  try {
    // A `toJSON` method can return undefined, whatever the library type says.
    const json: string | undefined = JSON.stringify(value);
    return json && json !== "{}" ? json : typeName;
  } catch {
    return typeName;
  }
}

export function toArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}
