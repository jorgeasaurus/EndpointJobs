import { z } from "zod";

import type { SourceCandidate } from "../collect";
import { buildUrl, fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import {
  addDays,
  buildStableJobId,
  cleanText,
  cleanUrl,
  deriveTools,
  formatProviderError,
  getJobStaleDays,
  getPositiveInteger,
  isEndpointRelevant,
  normalizeEmploymentTypeLabel,
  normalizeSearchText,
  parseDateLike
} from "../shared";
import { flag, nested, required, rows, text } from "../wire";
import { eachBoard, requiredList } from "./ats-boards";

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
const staleDays = getJobStaleDays();

const date = z.string().transform(parseDateLike).optional().catch(undefined);
const label = z.object({ label: text }).optional().catch(undefined);

// Fields stay optional so that a sparse detail never blanks what the listing said.
const smartPosting = z.object({
  id: required.transform(cleanText).pipe(z.string().min(1)), name: required, applyUrl: text, releasedDate: date,
  company: z.object({ name: text, identifier: text }).optional().catch(undefined),
  location: z.object({
    city: text, region: text, country: text, fullLocation: text, remote: flag, hybrid: flag, hybridDescription: text
  }).optional().catch(undefined),
  department: label, function: label, typeOfEmployment: label, experienceLevel: label,
  customField: z.array(nested({ valueLabel: text })).optional().catch(undefined),
  jobAd: z.object({ sections: z.record(z.string(), nested({ title: text, text })) }).optional().catch(undefined)
});
type SmartPosting = z.output<typeof smartPosting>;

function labelsOf({ department, function: role, typeOfEmployment, experienceLevel }: SmartPosting) {
  return [department, role, typeOfEmployment, experienceLevel].map((entry) => entry?.label);
}

function fetchPublic<Schema extends z.ZodType>(source: string, url: string, schema: Schema) {
  const apiKey = process.env.SMARTRECRUITERS_API_KEY ?? process.env.JOB_SMARTRECRUITERS_API_KEY;
  return fetchJson(source, url, schema, { headers: apiKey ? { "x-smarttoken": apiKey } : {} });
}

const postingPage = z.object({ content: z.array(z.unknown()), offset: z.number(), totalFound: z.number() });

async function searchPostings(postingsUrl: string, company: string, query: string) {
  const maxPages = getPositiveInteger(process.env.JOB_SMARTRECRUITERS_MAX_PAGES, 3);
  const postings: SmartPosting[] = [];

  for (let page = 0; page < maxPages; page += 1) {
    const url = buildUrl(postingsUrl, { q: query, limit: pageSize, offset: page * pageSize, destination: "PUBLIC" });
    const { content, offset, totalFound } = await fetchPublic(`SmartRecruiters ${company}`, url, postingPage);
    postings.push(...rows(smartPosting).parse(content));
    if (content.length === 0 || offset + content.length >= totalFound) break;
  }

  return postings;
}

function isStale({ releasedDate }: SmartPosting, fetchedAt: Date) {
  return releasedDate !== undefined && addDays(new Date(releasedDate), staleDays) < fetchedAt;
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
    const url = buildUrl(postingsUrl, {}, encodeURIComponent(posting.id));
    return { ...posting, ...await fetchPublic("SmartRecruiters detail", url, smartPosting) };
  } catch (error) {
    console.warn(`Skipping SmartRecruiters/${company}/${posting.id} detail: ${formatProviderError(error)}`);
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
      promising.forEach((posting) => postings.set(posting.id, posting));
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
    workplace: postedWorkplace(raw.location, location),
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
function postingUrl({ id, applyUrl, company }: SmartPosting, companyId: string, title: string) {
  const owner = company?.identifier ?? companyId;
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return cleanUrl(applyUrl)
    ?? (owner && `https://jobs.smartrecruiters.com/${encodeURIComponent(owner)}/${encodeURIComponent(id)}-${slug}`);
}

function formatPlace(place: SmartPosting["location"]) {
  return cleanText(place?.fullLocation).replace(/,\s*,/g, ",")
    || [place?.city, place?.region, place?.country].map(cleanText).filter(Boolean).join(", ");
}

function postedWorkplace(place: SmartPosting["location"], location: string) {
  if (place?.remote) return "Remote";
  if (place?.hybrid) return "Hybrid";
  return location ? "On-site" : "Unknown";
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
