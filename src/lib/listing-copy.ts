import { repairSummaryText } from "@/lib/job-description";
import { normalizeText } from "@/lib/text";

const boilerplatePreview = /\b(?:listing|posting)\s+preview\b/i;
const boilerplateDescription = /\b(?:(?:full|complete)\s+description|description is available)\b/i;
const boilerplateDestination = /\b(?:source posting|original posting|employer(?:'s)? (?:site|listing|posting))\b/i;

const sourceStopWords = new Set(["via", "the", "jobs", "job", "io", "com", "app"]);

export function isBoilerplateListingText(value: string | null | undefined) {
  const text = normalizeText(value ?? "");
  return text.length >= 48
    && [boilerplatePreview, boilerplateDescription, boilerplateDestination].every((pattern) => pattern.test(text));
}

/** The card preview: provider spacing repaired, repeated openings collapsed. */
export function presentSummary(summary: string) {
  const kept: string[] = [];

  for (const sentence of normalizeText(repairSummaryText(summary)).split(/(?<=[.!?])\s+/)) {
    if (!kept.some((previous) => haveSameOpening(previous, sentence))) kept.push(sentence);
  }
  return kept.join(" ");
}

function haveSameOpening(left: string, right: string) {
  const first = openingOf(left);
  const second = openingOf(right);
  return Math.min(first.length, second.length) >= 24 && (first.startsWith(second) || second.startsWith(first));
}

function openingOf(sentence: string) {
  return sentence.replace(/(?:\.{3}|…)\s*$/u, "").trim().toLowerCase().slice(0, 48);
}

type SourceLabels = { badge: string; detail: undefined } | { badge: undefined; detail: string };

export function cardSourceLabels(source: string, attribution: string | undefined): SourceLabels {
  const detail = attribution?.trim();
  return detail && !isSameSource(source, detail) ? { badge: undefined, detail } : { badge: source, detail: undefined };
}

function isSameSource(source: string, attribution: string) {
  const left = sourceTokens(source);
  const right = sourceTokens(attribution);
  if (left.length === 0 || right.length === 0) {
    return source.trim().toLowerCase() === attribution.toLowerCase();
  }
  return left.length === right.length && left.every((token) => right.includes(token));
}

function sourceTokens(value: string) {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1 && !sourceStopWords.has(token));
}
