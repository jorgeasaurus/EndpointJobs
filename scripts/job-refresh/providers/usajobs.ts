import { z } from "zod";

import { clean, oneOrMany } from "../board-wire";
import type { SourceCandidate } from "../collect";
import { buildUrl, fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import { collectSearchPages } from "../search-pages";
import {
  buildStableJobId,
  cleanText,
  cleanUrl,
  getBoundedInteger,
  getCsvConfig,
  getPositiveInteger,
  inferWorkplace,
  normalizeFirstEmploymentType,
  normalizeSalary,
  parseDateLike
} from "../shared";
import { nested, rows, text } from "../wire";

const defaultQueries = [
  "endpoint management",
  "endpoint engineer",
  "desktop engineer",
  "end user computing",
  "Intune",
  "mobile device management",
  "client platform"
];

const labels = oneOrMany(z.object({ Name: text, Code: text }));
const remote = z.union([z.boolean(), z.stringbool({ truthy: ["true"], falsy: ["false"] })]).optional().catch(undefined);
const pay = z.unknown().optional().transform((value) => Number.parseFloat(String(value)));

const place = z.object({ LocationName: text, CityName: text, CountrySubDivisionCode: text, CountryCode: text })
  .transform((raw) => cleanText(
    raw.LocationName ?? [raw.CityName, raw.CountrySubDivisionCode, raw.CountryCode].filter(Boolean).join(", ")
  ));

const payRange = z.object({ MinimumRange: pay, MaximumRange: pay, RateIntervalCode: clean, Description: clean });

const details = nested({
  JobSummary: clean, MajorDuties: clean, Requirements: clean, KeyRequirements: oneOrMany(clean), Education: clean,
  Evaluations: clean, OtherInformation: clean, WhoMayApply: nested({ Name: text }), LowGrade: text, HighGrade: text,
  RemoteIndicator: remote
});

const posting = z.object({
  PositionID: text, PositionTitle: clean, PositionURI: text, ApplyURI: oneOrMany(text),
  PositionLocationDisplay: clean, PositionLocation: oneOrMany(place), OrganizationName: clean, DepartmentName: clean,
  JobCategory: labels, JobGrade: labels, PositionSchedule: labels, PositionOfferingType: labels,
  QualificationSummary: clean, PositionRemuneration: oneOrMany(payRange), RemoteIndicator: remote,
  PublicationStartDate: text, PositionStartDate: text, ApplicationCloseDate: text, PositionEndDate: text,
  PositionFormattedDescription: oneOrMany(z.object({ Content: clean })), UserArea: nested({ Details: details })
});

type Posting = z.output<typeof posting>;

const searchItem = z.object({ MatchedObjectId: text, MatchedObjectDescriptor: posting })
  .transform(({ MatchedObjectId, MatchedObjectDescriptor: raw }): SourceCandidate => {
    const company = raw.OrganizationName || raw.DepartmentName;
    const sourceUrl = cleanUrl(raw.PositionURI);
    const location = raw.PositionLocationDisplay
      || [...new Set(raw.PositionLocation.filter(Boolean))].slice(0, 3).join("; ");
    const description = describePosting(raw);
    return {
      id: buildStableJobId(
        "usajobs",
        company,
        raw.PositionTitle,
        cleanText(raw.PositionID ?? MatchedObjectId ?? sourceUrl)
      ),
      title: raw.PositionTitle,
      company,
      location,
      workplace: isRemote(raw) ? "Remote" : inferWorkplace(location, description),
      postedAt: parseDateLike(raw.PublicationStartDate ?? raw.PositionStartDate),
      lifetime: { kind: "closes", at: parseDateLike(raw.ApplicationCloseDate ?? raw.PositionEndDate) },
      source: "USAJOBS",
      sourceUrl,
      applyUrl: raw.ApplyURI.map(cleanUrl).find(Boolean),
      attributionLabel: "USAJOBS",
      termsProfile: "public-api",
      description,
      sourceTags: tagPosting(raw),
      salary: annualSalary(raw),
      employmentType: normalizeFirstEmploymentType(raw.PositionSchedule.map(({ Name }) => Name))
    };
  });

function isRemote({ RemoteIndicator, UserArea }: Posting) {
  return RemoteIndicator ?? UserArea.Details.RemoteIndicator;
}

function describePosting({ QualificationSummary, PositionFormattedDescription, UserArea: { Details } }: Posting) {
  return [
    Details.JobSummary,
    QualificationSummary,
    Details.MajorDuties,
    Details.Requirements,
    ...Details.KeyRequirements,
    Details.Education,
    Details.Evaluations,
    Details.OtherInformation,
    ...PositionFormattedDescription.map(({ Content }) => Content)
  ].filter(Boolean).join("\n\n");
}

function tagPosting(raw: Posting) {
  const { WhoMayApply, LowGrade, HighGrade } = raw.UserArea.Details;
  const low = LowGrade ?? HighGrade;
  return [
    raw.DepartmentName,
    ...[raw.JobCategory, raw.JobGrade, raw.PositionSchedule, raw.PositionOfferingType]
      .flat().flatMap(({ Name, Code }) => [Name, Code]),
    WhoMayApply.Name,
    low && `Grade ${low}-${HighGrade ?? low}`
  ].map(cleanText);
}

function annualSalary({ PositionRemuneration }: Posting) {
  const range = PositionRemuneration
    .find(({ RateIntervalCode, Description }) => /pa|per year|annual/i.test(`${RateIntervalCode} ${Description}`));
  return range && normalizeSalary(range.MinimumRange, range.MaximumRange, "USD", "source");
}

const searchPage = z.object({
  SearchResult: z.object({ SearchResultItems: rows(searchItem), UserArea: nested({ NumberOfPages: text }) })
});

function getCredentials() {
  const { env } = process;
  const apiKey = env.USAJOBS_API_KEY ?? env.JOB_USAJOBS_API_KEY;
  const email = env.USAJOBS_USER_AGENT_EMAIL ?? env.JOB_USAJOBS_USER_AGENT_EMAIL ?? env.USAJOBS_EMAIL;
  if (apiKey && email) return { "user-agent": email, "authorization-key": apiKey };
  throw new Error(
    "USAJOBS credentials are required: set USAJOBS_API_KEY or JOB_USAJOBS_API_KEY, "
    + "and USAJOBS_USER_AGENT_EMAIL, JOB_USAJOBS_USER_AGENT_EMAIL, or USAJOBS_EMAIL"
  );
}

export const usaJobsProvider: ProviderAdapter<"usajobs"> = {
  id: "usajobs",
  displayName: "USAJOBS",
  defaultUrl: "https://data.usajobs.gov/api/search",
  fetchJobs: async ({ url, fetchedAt }) => {
    const headers = getCredentials();
    const filters = {
      JobCategoryCode: "2210",
      DatePosted: getBoundedInteger(process.env.JOB_USAJOBS_DATE_POSTED_DAYS, 30, 0, 60),
      ResultsPerPage: getBoundedInteger(process.env.JOB_USAJOBS_RESULTS_PER_PAGE, 100, 1, 500)
    };
    return collectSearchPages({
      label: "USAJOBS",
      fetchedAt,
      queries: getCsvConfig("JOB_USAJOBS_QUERIES", defaultQueries),
      maxPages: getBoundedInteger(process.env.JOB_USAJOBS_MAX_PAGES, 3, 1, 100),
      onFailure: { kind: "abort" },
      load: async ({ query, page }) => {
        const { SearchResult: { SearchResultItems, UserArea } } = await fetchJson(
          "USAJOBS",
          buildUrl(url, {
            Keyword: query, ...filters, Page: page, Fields: "Full", SortField: "opendate", SortDirection: "desc"
          }),
          searchPage,
          { headers }
        );
        return { candidates: SearchResultItems, hasMore: page < getPositiveInteger(UserArea.NumberOfPages, 1) };
      }
    });
  }
};
