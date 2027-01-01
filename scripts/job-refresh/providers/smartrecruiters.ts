import { z } from "zod";

import { eachBoard, requiredList, type SourceCandidate } from "../collect";
import { buildUrl, fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import {
  addDays,
  buildStableJobId,
  cleanText,
  cleanUrl,
  deriveTools,
  flaggedWorkplace,
  formatProviderError,
  getJobStaleDays,
  getPositiveInteger,
  isEndpointRelevant,
  normalizeEmploymentTypeLabel,
  normalizeSearchText
} from "../shared";
import { date, flag, nested, required, rows, text } from "../wire";

const defaultCompanies = ["Continental", "BoschGroup"];
const defaultQueries = [
  "endpoint",
  "intune",
  "jamf",
  "sccm",
  "end user computing",
  "desktop engineer",
  "client environment",
  "client platform",
  "windows client",
  "macos client",
  "mobile device management",
  "unified endpoint",
  "digital workplace"
];
const pageSize = 100;

const label = z.object({ label: text }).optional().catch(undefined);

const postingId = ({ id, uuid }: { id?: string; uuid?: string }) => cleanText(id ?? uuid);

// Fields stay optional so that a sparse detail never blanks what the listing said.
const smartPosting = z.object({
  id: text, uuid: text, name: required, applyUrl: text, releasedDate: date,
  company: z.object({ name: text, identifier: text }).optional().catch(undefined),
  location: z.object({
    city: text, region: text, country: text, fullLocation: text, remote: flag, hybrid: flag, hybridDescription: text
  }).optional().catch(undefined),
  department: label, function: label, typeOfEmployment: label, experienceLevel: label,
  customField: z.array(nested({ valueLabel: text })).optional().catch(undefined),
  jobAd: z.object({ sections: z.record(z.string(), nested({ title: text, text })) }).optional().catch(undefined)
}).refine(postingId, "names no posting");
type SmartPosting = z.output<typeof smartPosting>;

function labelsOf({ department, function: role, typeOfEmployment, experienceLevel }: SmartPosting) {
  return [department, role, typeOfEmployment, experienceLevel].map((entry) => entry?.label);
}

const postingPage = z.object({ content: z.array(z.unknown()), offset: z.number(), totalFound: z.number() });

/** The public API answers without a key. */
function keyHeader(): RequestInit {
  const apiKey = process.env.SMARTRECRUITERS_API_KEY ?? process.env.JOB_SMARTRECRUITERS_API_KEY;
  return apiKey ? { headers: { "x-smarttoken": apiKey } } : {};
}

async function searchPostings(postingsUrl: string, company: string, query: string) {
  const maxPages = getPositiveInteger(process.env.JOB_SMARTRECRUITERS_MAX_PAGES, 3);
  const postings: SmartPosting[] = [];

  for (let page = 0; page < maxPages; page += 1) {
    const url = buildUrl(postingsUrl, { q: query, limit: pageSize, offset: page * pageSize, destination: "PUBLIC" });
    const { content, offset, totalFound } = await fetchJson(`SmartRecruiters ${company}`, url, postingPage, keyHeader());
    postings.push(...rows(smartPosting).parse(content));
    if (content.length === 0 || offset + content.length >= totalFound) break;
  }

  return postings;
}

function isStale({ releasedDate }: SmartPosting, fetchedAt: Date) {
  return releasedDate !== undefined && addDays(new Date(releasedDate), getJobStaleDays()) < fetchedAt;
}

/** Details cost one request each, so only listings that could be published get one. */
function deservesDetail(posting: SmartPosting, fetchedAt: Date) {
  if (isStale(posting, fetchedAt)) return false;

  const title = normalizeSearchText(posting.name);
  const listing = normalizeSearchText([posting.name, ...labelsOf(posting)].join(" "));
  return isEndpointRelevant(listing, title, deriveTools(listing)) || (
    /client environment|windows client|mobile device|managed devices/.test(title)
    && /administrator|architect|engineer|expert|lead|manager|specialist/.test(title)
  );
}

async function withDetail(posting: SmartPosting, postingsUrl: string, company: string) {
  try {
    const url = buildUrl(postingsUrl, {}, encodeURIComponent(postingId(posting)));
    return { ...posting, ...await fetchJson("SmartRecruiters detail", url, smartPosting, keyHeader()) };
  } catch (error) {
    console.warn(`Skipping SmartRecruiters/${company}/${postingId(posting)} detail: ${formatProviderError(error)}`);
    return posting;
  }
}

async function loadCompany(baseUrl: string, company: string, fetchedAt: Date) {
  const postingsUrl = buildUrl(baseUrl, {}, `${encodeURIComponent(company)}/postings`);
  const queries = requiredList("JOB_SMARTRECRUITERS_QUERIES", defaultQueries);
  const postings = new Map<string, SmartPosting>();
  const failures: string[] = [];

  for (const query of queries) {
    try {
      const found = await searchPostings(postingsUrl, company, query);
      const promising = found.filter((posting) => deservesDetail(posting, fetchedAt));
      promising.forEach((posting) => postings.set(postingId(posting), posting));
    } catch (error) {
      failures.push(`query ${query}: ${formatProviderError(error)}`);
      console.warn(`Skipping SmartRecruiters/${company} ${failures.at(-1)}`);
    }
  }
  if (failures.length === queries.length) throw new Error(failures.join("; "));

  const candidates: SourceCandidate[] = [];
  for (const posting of postings.values()) {
    const detailed = await withDetail(posting, postingsUrl, company);
    if (!isStale(detailed, fetchedAt)) candidates.push(smartCandidate(detailed, company));
  }
  return candidates;
}

function smartCandidate(raw: SmartPosting, companyId: string): SourceCandidate {
  const title = cleanText(raw.name);
  const company = cleanText(raw.company?.name) || cleanText(companyId.replace(/([a-z0-9])([A-Z])/g, "$1 $2"));
  const sourceUrl = postingUrl(raw, companyId, title);
  const location = formatPlace(raw.location);

  return {
    id: buildStableJobId("smartrecruiters", companyId, title, sourceUrl),
    title,
    company,
    location,
    workplace: flaggedWorkplace(raw.location) ?? (location ? "On-site" : "Unknown"),
    postedAt: raw.releasedDate,
    source: "SmartRecruiters",
    sourceUrl,
    attributionLabel: `SmartRecruiters / ${company}`,
    termsProfile: "public-api",
    description: describePosting(raw.jobAd?.sections ?? {}),
    sourceTags: [
      ...labelsOf(raw),
      raw.location?.hybridDescription,
      ...(raw.customField ?? []).map((field) => field.valueLabel)
    ],
    employmentType: normalizeEmploymentTypeLabel(raw.typeOfEmployment?.label)
  };
}

/** Empty when the posting names a blank employer, which has no public page. */
function postingUrl(raw: SmartPosting, companyId: string, title: string) {
  const owner = raw.company?.identifier ?? companyId;
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const page = `${encodeURIComponent(postingId(raw))}-${slug}`;
  return cleanUrl(raw.applyUrl) ?? (owner && `https://jobs.smartrecruiters.com/${encodeURIComponent(owner)}/${page}`);
}

function formatPlace(place: SmartPosting["location"]) {
  return cleanText(place?.fullLocation).replace(/,\s*,/g, ",")
    || [place?.city, place?.region, place?.country].map(cleanText).filter(Boolean).join(", ");
}

type Sections = NonNullable<SmartPosting["jobAd"]>["sections"];

/** Puts the role before the employer's boilerplate. */
function describePosting(
  { jobDescription, qualifications, additionalInformation, companyDescription, ...others }: Sections
) {
  return [jobDescription, qualifications, additionalInformation, companyDescription, ...Object.values(others)]
    .filter((section) => section?.text?.trim())
    .map((section) => `${section?.title ? `<h2>${cleanText(section.title)}</h2>` : ""}${section?.text?.trim()}`)
    .join("\n\n");
}

export const smartRecruitersProvider: ProviderAdapter<"smartrecruiters"> = {
  id: "smartrecruiters",
  displayName: "SmartRecruiters",
  defaultUrl: "https://api.smartrecruiters.com/v1/companies",
  fetchJobs: eachBoard("SmartRecruiters", "JOB_SMARTRECRUITERS_COMPANIES", defaultCompanies, loadCompany)
};
