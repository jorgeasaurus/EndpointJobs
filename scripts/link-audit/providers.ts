import { z } from "zod";

/** A public job-detail API that can answer for a page whose HTML is only an application shell. */
export type ProviderProbe = {
  provider: string;
  url: string;
  payloads: { open: z.ZodType; closed: z.ZodType; missing: (status: number) => z.ZodType };
};
export type ProviderResult = { status: "ok" | "dead" | "unverified"; reason: string };

type JobBoard = {
  provider: string;
  /** Matches host and path. Its groups are the arguments of `url` and `payloads`. */
  address: RegExp;
  url: (...groups: string[]) => string;
  payloads: (...groups: string[]) => ProviderProbe["payloads"];
};

const workdayPosting = z.object({ title: z.string(), id: z.string() });

const jobBoards: readonly JobBoard[] = [
  {
    provider: "Workday",
    address: new RegExp(
      String.raw`^(([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com)/(?:[a-z]{2}-[A-Z]{2}/)?([\w-]+)(/job/.+?)(?:/apply)?/?$`
    ),
    url: (host, tenant, site, job) => `https://${host}/wday/cxs/${tenant}/${site}${job}`,
    payloads: () => ({
      open: z.object({ jobPostingInfo: workdayPosting.extend({ canApply: z.literal(true), posted: z.literal(true) }) }),
      closed: z.object({
        jobPostingInfo: z.union([
          workdayPosting.extend({ canApply: z.literal(false) }),
          workdayPosting.extend({ posted: z.literal(false) })
        ])
      }),
      missing: (status) => z.object({
        httpStatus: z.literal(status),
        message: z.string().startsWith("not found: Job_Posting_Anchor_ID=")
      })
    })
  },
  {
    provider: "Greenhouse",
    address: /^(?:job-)?boards\.greenhouse\.io\/([\w-]+)\/jobs\/(\d+)\/?$/,
    url: (board, id) => `https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${id}`,
    payloads: (_board, id) => ({
      open: z.object({ id: z.coerce.string().pipe(z.literal(id)), title: z.string() }),
      closed: z.never(),
      missing: (status) => z.object({ status: z.literal(status), error: z.literal("Job not found") })
    })
  },
  {
    provider: "Lever",
    address: /^jobs\.((?:eu\.)?lever\.co)\/([\w-]+)\/([a-f0-9-]{36})(?:\/apply)?\/?$/i,
    url: (host, company, id) => `https://api.${host}/v0/postings/${company}/${id}`,
    payloads: (_host, _company, id) => ({
      open: z.object({ id: z.literal(id), text: z.string() }),
      closed: z.never(),
      missing: () => z.object({ ok: z.literal(false), error: z.literal("Document not found") })
    })
  },
  {
    provider: "Recruitee",
    address: /^([a-z0-9-]+\.recruitee\.com)\/o\/([\w-]+)(?:\/(?:c\/new|apply))?\/?$/,
    url: (host, slug) => `https://${host}/api/offers/${slug}`,
    payloads: (_host, slug) => ({
      open: z.object({
        offer: z.object({ slug: z.literal(slug), title: z.string(), status: z.literal("published") })
      }),
      closed: z.never(),
      missing: () => z.object({ error: z.literal("Not Found") })
    })
  }
];

export function getProviderProbe(value: string): ProviderProbe | null {
  const page = URL.parse(value);
  if (!page || !/^https?:$/.test(page.protocol) || page.username || page.password || page.port) return null;
  for (const { provider, address, url, payloads } of jobBoards) {
    const groups = address.exec(`${page.hostname}${page.pathname}`)?.slice(1);
    if (groups) return { provider, url: url(...groups), payloads: payloads(...groups) };
  }
  return null;
}

/** Never interpret a challenge page, authorization failure, or malformed payload as a dead job. */
export function classifyProviderPayload(
  { provider, payloads }: ProviderProbe,
  status: number,
  body: string
): ProviderResult {
  const payload = parseJson(body);
  const answers = (schema: z.ZodType) => schema.safeParse(payload).success;
  const isSuccess = status >= 200 && status < 300;
  const isMissing = status === 404 || status === 410;

  if (isMissing && answers(payloads.missing(status))) {
    return { status: "dead", reason: `${provider} job API confirms posting not found (${status})` };
  }
  if (isSuccess && answers(payloads.closed)) {
    return { status: "dead", reason: `${provider} reports posting closed or applications disabled` };
  }
  if (isSuccess && answers(payloads.open)) {
    return { status: "ok", reason: `${provider} public job API contains the open posting` };
  }
  return { status: "unverified", reason: `${provider} response did not verify the posting` };
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}
