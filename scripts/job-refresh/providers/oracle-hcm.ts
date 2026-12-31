import { z } from "zod";

import type { Job, Workplace } from "../../../src/types/job";
import { closingDate, parseResponse, publicationDate, timeLeft, toEmployerJob } from "../employer-snapshot";
import { buildUrl, HttpError } from "../http";
import type { ProviderAdapter } from "../provider";
import {
  buildStableJobId,
  formatProviderError,
  normalizeEmploymentTypeLabel,
  stripHtml
} from "../shared";

const publicOrigin = "https://fa-etum-saasfaprod1.fa.ocs.oraclecloud.com";
const site = { number: "floridablue", company: "Florida Blue" };
const queries = ["macOS", "Jamf", "Intune", "endpoint"];
const pageSize = 25;
const maxDetails = 50;
const workplaces: Workplace[] = ["Remote", "Hybrid", "On-site"];

/** Stops the whole refresh: a partial Oracle HCM snapshot must never be published. */
export class OracleHcmIncompleteSnapshotError extends Error {
  constructor(cause: unknown) {
    super(`Oracle HCM incomplete snapshot: ${formatProviderError(cause)}`, { cause });
    this.name = "OracleHcmIncompleteSnapshotError";
  }
}

export const oracleHcmProvider: ProviderAdapter<"oraclehcm"> = {
  id: "oraclehcm",
  displayName: "Oracle HCM",
  defaultUrl: `${publicOrigin}/hcmRestApi/resources/latest`,
  fetchJobs: async ({ url, fetchedAt }) => {
    const api = { url, deadline: Date.now() + 60_000 };
    try {
      const jobs: Job[] = [];
      for (const id of await findRequisitions(api)) {
        const requisition = await fetchRequisition(api, id);
        const job = requisition && toOracleJob(requisition, fetchedAt);
        if (job) jobs.push(job);
      }
      return jobs;
    } catch (error) {
      throw new OracleHcmIncompleteSnapshotError(error);
    }
  }
};

type Api = { url: string; deadline: number };

const malformed = "malformed requisition";
const listedRequisition = z.looseObject({
  Id: z.string(malformed).regex(/^\d+$/, malformed),
  Title: z.string(malformed).trim().min(1, malformed)
}, malformed);
const searchResponse = z.object({
  items: z.tuple([
    z.object({ requisitionList: z.array(listedRequisition), TotalJobsCount: z.int().nonnegative() })
  ], z.unknown())
});

const optionalText = z.string().nullish();
const openRequisition = listedRequisition.extend({
  ExternalPostedStartDate: publicationDate,
  ExternalPostedEndDate: closingDate,
  ExternalDescriptionStr: optionalText,
  ExternalResponsibilitiesStr: optionalText,
  ExternalQualificationsStr: optionalText,
  PrimaryLocation: optionalText,
  WorkplaceType: optionalText,
  JobSchedule: optionalText
});
type Requisition = z.output<typeof openRequisition>;

async function requestOracle<Schema extends z.ZodType>(
  { url, deadline }: Api,
  path: string,
  params: Record<string, string>,
  schema: Schema
) {
  const response = await fetch(buildUrl(url, { onlyData: "true", ...params }, path), {
    headers: { accept: "application/json", "accept-language": "en-US" },
    signal: AbortSignal.timeout(Math.min(20_000, timeLeft(deadline)))
  });
  timeLeft(deadline);
  if (!response.ok) throw new HttpError("Oracle HCM", response.status, response.statusText, "");
  const json: unknown = await response.json();
  timeLeft(deadline);
  return parseResponse("Oracle HCM", schema, json);
}

/** Collects the requisition IDs of every query, and rejects any result that is not complete. */
async function findRequisitions(api: Api) {
  const ids = new Set<string>();
  for (const query of queries) {
    const found = new Set<string>();
    let reportedTotal: number | undefined;
    do {
      const { items: [page] } = await requestOracle(api, "recruitingCEJobRequisitions", {
        expand: "requisitionList",
        finder: `findReqs;siteNumber=${site.number},keyword=${query},limit=${pageSize},offset=${found.size}`
      }, searchResponse);
      reportedTotal ??= page.TotalJobsCount;
      if (page.TotalJobsCount !== reportedTotal) {
        throw new Error("Oracle HCM search TotalJobsCount changed during pagination");
      }
      if (page.requisitionList.length !== Math.min(pageSize, reportedTotal - found.size)) {
        throw new Error("Oracle HCM search result count did not match TotalJobsCount");
      }
      for (const { Id: id } of page.requisitionList) {
        addUnique(found, id);
        ids.add(id);
      }
      if (ids.size > maxDetails) throw new Error(`Oracle HCM exceeded the ${maxDetails} detail result bound`);
    } while (found.size < reportedTotal);
  }
  return ids;
}

function addUnique(found: Set<string>, id: string) {
  if (found.has(id)) throw new Error(`Oracle HCM search repeated requisition ${id}`);
  found.add(id);
}

async function fetchRequisition(api: Api, id: string) {
  const schema = z.object({ items: z.array(z.unknown()) });
  try {
    const { items } = await requestOracle(
      api, "recruitingCEJobRequisitionDetails", { finder: `ById;Id=${id}` }, schema
    );
    const item = items.find((candidate) => listedRequisition.safeParse(candidate).data?.Id === id);
    if (!item) throw new Error(`Oracle HCM missing detail for ${id}`);
    const parsed = openRequisition.safeParse(item);
    if (parsed.success) return parsed.data;
    const [issue] = parsed.error.issues;
    throw new Error(`Oracle HCM invalid ${issue?.path.join(".")}: ${issue?.message} for ${id}`);
  } catch (error) {
    // A requisition can close between search and detail requests.
    if (error instanceof HttpError && [404, 410].includes(error.status)) return undefined;
    throw error;
  }
}

function toOracleJob(raw: Requisition, fetchedAt: Date) {
  const description = [raw.ExternalDescriptionStr, raw.ExternalResponsibilitiesStr, raw.ExternalQualificationsStr]
    .map((value) => stripHtml(value ?? "").trim()).filter(Boolean).join("\n\n");
  // Never replace unavailable employer details with search snippets.
  if (!description) throw new Error(`Oracle HCM missing description for ${raw.Id}`);
  const postedAt = raw.ExternalPostedStartDate;
  if (new Date(postedAt) > fetchedAt) return null;
  const sourceUrl = `${publicOrigin}/hcmUI/CandidateExperience/en/sites/${site.number}/job/${raw.Id}`;
  return toEmployerJob({
    id: buildStableJobId("oraclehcm", site.number, raw.Id, sourceUrl),
    title: raw.Title,
    company: site.company,
    location: raw.PrimaryLocation ?? undefined,
    workplace: workplaces.find((workplace) => workplace === raw.WorkplaceType),
    postedAt,
    fetchedAt,
    source: "Oracle HCM",
    sourceUrl,
    attributionLabel: site.company,
    termsProfile: "public-api",
    description,
    descriptionFormat: "text",
    employmentType: normalizeEmploymentTypeLabel(raw.JobSchedule)
  }, new Date(postedAt), raw.ExternalPostedEndDate);
}
