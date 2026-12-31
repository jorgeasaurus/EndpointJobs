import { choice, TypeSafeClient } from "@typesafe-ai/sdk";
import { z } from "zod";

import type { VisaSponsorship } from "../../src/lib/visa-sponsorship";
import type { Job } from "../../src/types/job";
import { formatProviderError, getSponsorshipClassificationDescription } from "./shared";
import type { StatedStatus } from "./sponsorship-rules";
import { analyzeVisaSponsorship } from "./visa-sponsorship";

const maxPassages = 24;
const maxPassageLength = 1_200;
const maxContextLength = 256;
const sponsorshipSignal = new RegExp(
  String.raw`\b(?:sponsorship|visas?|immigration|work authori[sz]ation|employment authori[sz]ation|work permits?|H-?1B`
    + String.raw`|OPT|CPT|sponsor(?:s|ed|ing)?\s+(?:visas?|candidates?|applicants?|employees?))\b`,
  "gi"
);

/** Each request costs money, so a value outside its range falls back to the default instead of failing the refresh. */
const settingsSchema = z.object({
  JOB_JEV_MODEL: z.string().default("jev-latest"),
  JOB_JEV_MIN_CONFIDENCE: z.coerce.number().min(0).max(1).catch(0.8),
  JOB_JEV_MAX_REQUESTS: z.coerce.number().int().min(0).transform((value) => Math.min(value, 500)).catch(50),
  JOB_JEV_CONCURRENCY: z.coerce.number().int().min(1).transform((value) => Math.min(value, 12)).catch(4),
  JOB_JEV_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(30_000).catch(8_000),
  JOB_JEV_MAX_RETRIES: z.coerce.number().int().min(0).max(3).catch(0)
});

const instructions = {
  task: "Choose the single option that best represents the employer's visa or work-authorization sponsorship policy "
    + "for this job.",
  rules: [
    "Use only explicit employer policy in `candidate_passages`.",
    "A question asked of an applicant, accepted visa type, relocation benefit, or existing work authorization does not "
      + "by itself mean sponsorship is offered.",
    "If statements conflict, are hypothetical, or do not clearly establish a policy, choose `not_stated`.",
    "Select a passage option only when that exact passage supports its attached status."
  ]
};
const statusDefinitions: ReadonlyArray<{ status: StatedStatus; definition: string }> = [
  {
    status: "available",
    definition: "The employer explicitly offers or will provide visa or employment sponsorship for this job without a "
      + "stated candidate-specific limitation."
  },
  {
    status: "case-by-case",
    definition: "The employer may sponsor or will consider sponsorship depending on the candidate, role, approval, "
      + "qualifications, or another stated condition."
  },
  {
    status: "unavailable",
    definition: "The employer explicitly will not sponsor this job, or applicants must already have work authorization "
      + "without employer sponsorship."
  }
];

type JevRequest = {
  state: { job: { title: string; company: string }; candidate_passages: Record<string, string> };
  instructions: typeof instructions;
  criteria: Record<string, Record<string, string> | string>;
  model: string;
};
type JevAnswer = { choice: string; confidence: number; model: string };
export type JevChoiceEvaluator = (request: JevRequest) => Promise<JevAnswer>;

type SponsorshipInput = { description: string; sourceUrl: string; title?: string; company?: string };
/** `null` keeps the exact rules but never asks JEV, as when no key is configured. */
type JevOptions = { evaluator?: JevChoiceEvaluator | null };

type JevSponsorshipResult =
  | { method: "deterministic"; sponsorship: VisaSponsorship }
  | { method: "jev"; sponsorship: VisaSponsorship; confidence: number; model: string }
  | { method: "not-stated"; sponsorship: VisaSponsorship }
  | { method: "failed"; sponsorship: VisaSponsorship; error: string };

const notStated = { method: "not-stated", sponsorship: { status: "not-stated" } } as const;

export async function classifyVisaSponsorshipWithJev(
  input: SponsorshipInput,
  { evaluator = createEvaluator() }: JevOptions = {}
): Promise<JevSponsorshipResult> {
  const reading = analyzeVisaSponsorship(input.description, input.sourceUrl);
  if (reading.kind === "stated") return { method: "deterministic", sponsorship: reading.sponsorship };

  const passages = reading.kind === "silent" ? extractJevSponsorshipPassages(input.description) : [];
  if (passages.length === 0 || !evaluator) return notStated;
  try {
    return await askJev(input, passages, evaluator);
  } catch (error) {
    return { ...notStated, method: "failed", error: formatProviderError(error) };
  }
}

async function askJev(
  { sourceUrl, title = "", company = "" }: SponsorshipInput,
  passages: string[],
  evaluator: JevChoiceEvaluator
): Promise<JevSponsorshipResult> {
  const settings = settingsSchema.parse(process.env);
  const options = buildOptions(passages);
  const { choice: key, confidence, model } = await evaluator({
    state: {
      job: { title, company },
      candidate_passages: Object.fromEntries(passages.map((passage, index) => [`p${index}`, passage]))
    },
    instructions,
    criteria: {
      not_stated: "No candidate passage clearly and consistently states the employer's sponsorship policy for "
        + "this job.",
      ...Object.fromEntries(options.map((option) => [option.key, option.criterion]))
    },
    model: settings.JOB_JEV_MODEL
  });
  const selected = options.find((option) => option.key === key.replace(/:0+(?=\d)/, ":"));
  return selected && Number.isFinite(confidence) && confidence >= settings.JOB_JEV_MIN_CONFIDENCE
    ? { method: "jev", sponsorship: { ...selected.claim, sourceUrl }, confidence, model }
    : notStated;
}

/** One answer per passage and status, so a choice always names its evidence. */
function buildOptions(passages: string[]) {
  return passages.flatMap((evidence, index) =>
    statusDefinitions.map(({ status, definition }) => ({
      key: `${status}:${index}`,
      claim: { status, evidence },
      criterion: { status: definition, evidence_reference: `\`candidate_passages.p${index}\`` }
    })));
}

export async function enrichVisaSponsorshipWithJev(
  jobs: Job[],
  { evaluator = createEvaluator(), maxRequests }: JevOptions & { maxRequests?: number } = {}
) {
  const requestLimit = maxRequests ?? process.env.JOB_JEV_MAX_REQUESTS;
  const settings = settingsSchema.parse({ ...process.env, JOB_JEV_MAX_REQUESTS: requestLimit });
  const output = jobs.map(withStatedSponsorship);
  const undecided = [...output.entries()].filter(([, job]) => isWorthAsking(job));
  if (!evaluator) return { jobs: output, classified: 0, attempted: 0, skipped: 0, failed: 0 };

  const candidates = undecided.slice(0, settings.JOB_JEV_MAX_REQUESTS);
  const queue = candidates.values();
  const methods: Array<JevSponsorshipResult["method"]> = [];
  const work = async () => {
    // Every worker drains the same iterator.
    for (const [index, job] of queue) {
      const { title, company, sourceUrl } = job;
      const description = getSponsorshipClassificationDescription(job);
      const result = await classifyVisaSponsorshipWithJev({ description, sourceUrl, title, company }, { evaluator });
      methods.push(result.method);
      if (result.method === "jev") output[index] = { ...job, visaSponsorship: result.sponsorship };
    }
  };
  await Promise.all(Array.from({ length: settings.JOB_JEV_CONCURRENCY }, work));

  return {
    jobs: output,
    classified: methods.filter((method) => method === "jev").length,
    attempted: candidates.length,
    skipped: undecided.length - candidates.length,
    failed: methods.filter((method) => method === "failed").length
  };
}

function withStatedSponsorship(job: Job): Job {
  if (isSponsorshipKnown(job)) return job;
  const reading = analyzeVisaSponsorship(getSponsorshipClassificationDescription(job), job.sourceUrl);
  return reading.kind === "stated" ? { ...job, visaSponsorship: reading.sponsorship } : job;
}

function isWorthAsking(job: Job) {
  if (isSponsorshipKnown(job)) return false;
  const description = getSponsorshipClassificationDescription(job);
  return analyzeVisaSponsorship(description, job.sourceUrl).kind === "silent"
    && extractJevSponsorshipPassages(description).length > 0;
}

function isSponsorshipKnown({ visaSponsorship }: Job) {
  return visaSponsorship !== undefined && visaSponsorship.status !== "not-stated";
}

/** Sponsorship wording with its neighbouring paragraphs. Empty when there is too much to send. */
export function extractJevSponsorshipPassages(description: string) {
  const blocks = description
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n+/)
    .map((block) => block.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const passages = new Set(blocks.flatMap((block, index) => {
    const before = clipBlock(blocks[index - 1], "end");
    const after = clipBlock(blocks[index + 1], "start");
    const contextLength = [before, after].filter(Boolean).reduce((total, { length }) => total + length + 2, 0);
    return signalWindows(block, maxPassageLength - contextLength)
      .map((window) => [before, window, after].filter(Boolean).join("\n\n"));
  }));
  return passages.size > maxPassages ? [] : [...passages];
}

/** The whole block when it fits, else one window centred on each sponsorship signal. */
function signalWindows(block: string, length: number) {
  return [...block.matchAll(sponsorshipSignal)].map((match) => {
    const centred = match.index - Math.floor((length - match[0].length) / 2);
    const start = Math.max(0, Math.min(Math.max(0, centred), block.length - length));
    return block.slice(start, start + length).trim();
  });
}

function clipBlock(block = "", keep: "start" | "end") {
  if (block.length <= maxContextLength) return block;
  const clipped = keep === "end"
    ? block.slice(-maxContextLength).replace(/^\S*\s+/, "")
    : block.slice(0, maxContextLength).replace(/\s+\S*$/, "");
  return clipped.trim();
}

function createEvaluator(): JevChoiceEvaluator | null {
  const apiKey = process.env.TYPESAFE_API_KEY?.trim() || process.env.TYPESAFE_AI_APIKEY?.trim();
  if (!apiKey) return null;
  const settings = settingsSchema.parse(process.env);
  const client = new TypeSafeClient({
    apiKey,
    timeout: settings.JOB_JEV_TIMEOUT_MS,
    retry: { maxRetries: settings.JOB_JEV_MAX_RETRIES }
  });
  return async ({ state, instructions: question, criteria, model }) => {
    const response = await client.systemOne({ state, questions: { sponsorship: choice(question, criteria) }, model });
    return { ...response.answers.sponsorship, model: response.model };
  };
}
