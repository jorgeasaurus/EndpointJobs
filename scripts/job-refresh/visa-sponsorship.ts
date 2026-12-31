import type { VisaSponsorship } from "../../src/lib/visa-sponsorship";
import { classifySponsorshipStatement, type StatedStatus } from "./sponsorship-rules";
import { sponsorshipMatchText, sponsorshipStatementGroups } from "./sponsorship-statements";

export type SponsorshipReading =
  | { kind: "stated"; sponsorship: VisaSponsorship }
  /** No rule matched, but the description may still state a policy in other words. */
  | { kind: "silent" }
  /** The claims conflict, or a condition the rules cannot read limits one of them. */
  | { kind: "ambiguous" };

type Claim = { status: StatedStatus; evidence: string };
type StatementMatch = { status: StatedStatus; start: number; end: number };

const eligibilityQuestion =
  /^Is (?:this |the )?(?:role|position|job) eligible for (?:visa|immigration) sponsorship\?$/i;
// These continuations refer back to an assertion. An unsupported continuation
// cannot be discarded while retaining an unconditional promise or refusal.
const qualifyingContinuations = [
  /^(?:however|but|while|although|only|except|unless|subject to|internal transfers? only)\b/i,
  /^(?:not(?: available| eligible)?|unavailable|ineligible) for\b/i,
  /^(?:eligibility|availability) (?:is |remains )?(?:limited|restricted|subject to|determined)\b/i,
  /^for (?:internal transfers?|qualified|eligible|selected|certain|some|specific)\b/i,
  /^for (?:candidates?|applicants?) (?:who|with|meeting)\b/i,
  /^(?:this|that) (?:offer |statement |policy )?(?:does not|doesn't|doesn’t|is limited|applies only)\b/i
];

export function classifyVisaSponsorship(description: string, sourceUrl: string): VisaSponsorship {
  const reading = analyzeVisaSponsorship(description, sourceUrl);
  return reading.kind === "stated" ? reading.sponsorship : { status: "not-stated" };
}

export function analyzeVisaSponsorship(description: string, sourceUrl: string): SponsorshipReading {
  const groups = sponsorshipStatementGroups(description);
  const claims = groups?.map((statements, index) =>
    readGroup(statements, groups[index - 1]?.at(-1), groups[index + 1]?.[0]));
  if (!claims || claims.includes("ambiguous")) return { kind: "ambiguous" };

  const stated = claims.filter((claim) => typeof claim === "object");
  if (areConflicting(stated)) return { kind: "ambiguous" };
  const claim = stated.find(isConditional) ?? stated[0];
  return claim ? { kind: "stated", sponsorship: { ...claim, sourceUrl } } : { kind: "silent" };
}

function readGroup(statements: string[], before = "", after = ""): Claim | "ambiguous" | undefined {
  const texts = statements.map(sponsorshipMatchText);
  const matches = texts.flatMap((text, index) => matchStatement(text, texts[index + 1], index));
  const isQualified = matches.some(({ start, end }) =>
    isQualifyingContinuation(texts[start - 1] ?? sponsorshipMatchText(before))
    || isQualifyingContinuation(texts[end + 1] ?? sponsorshipMatchText(after)));
  if (isQualified || areConflicting(matches)) return "ambiguous";

  const [first] = matches;
  if (!first) return undefined;
  // An explicit limitation qualifies an offer, so it must travel with its evidence.
  const { status, end } = matches.some(isConditional)
    ? { status: "case-by-case" as const, end: matches.at(-1)?.end ?? first.end }
    : first;
  return { status, evidence: statements.slice(first.start, end + 1).join(" ") };
}

function matchStatement(text: string, answer = "", index: number): StatementMatch[] {
  const reply = eligibilityQuestion.test(text) && /^(yes|no)[.!]?$/i.exec(answer)?.[1];
  if (reply) {
    return [{ status: reply.toLowerCase() === "yes" ? "available" : "unavailable", start: index, end: index + 1 }];
  }
  const status = classifySponsorshipStatement(text);
  return status ? [{ status, start: index, end: index }] : [];
}

function isConditional({ status }: { status: StatedStatus }) {
  return status === "case-by-case";
}

function areConflicting(claims: ReadonlyArray<{ status: StatedStatus }>) {
  const refusals = claims.filter(({ status }) => status === "unavailable").length;
  return refusals > 0 && refusals < claims.length;
}

function isQualifyingContinuation(matchText: string) {
  // Removing a marker can leave spaces or uncover another marker, which would hide the restriction.
  const text = sponsorshipMatchText(matchText.replace(/\s+/g, " ").trim());
  return qualifyingContinuations.some((pattern) => pattern.test(text)) && !classifySponsorshipStatement(text);
}
