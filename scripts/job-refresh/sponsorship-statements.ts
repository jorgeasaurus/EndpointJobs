import { classifySponsorshipStatement } from "./sponsorship-rules";

const listMarker = /(?:^|\n)[ \t]*(?:[-*•]|\d+[.)])[ \t]+/;
const sponsorshipMention = /\bsponsor(?:ship|s|ing)?\b/i;
const qualificationHeading = /^(?:required(?: qualifications)?|minimum qualifications|qualifications|requirements):?$/i;
const experienceItem = /^\d+\+?\s+years?\b/i;
const qualificationItem = /^(?:\d+\+?\s+years?\b|ability to\b|experience (?:with|in)\b)/i;
// Keeps U.S. and U.K. within a statement, including work-authorization requirements.
const statementBreak = /(?<=[.!?;])(?<!\b[A-Z]\.)(?=\s|[A-Z])|(?<=\.)(?=\s+[A-Z][a-z])/;

export function sponsorshipMatchText(text: string) {
  return text.replace(/\*\*|__/g, "").replace(/^#{1,6}\s+/, "");
}

/**
 * Statements grouped by the paragraph or list entry they share. Undefined when a
 * list mentions sponsorship but its structure leaves the claim's scope unclear.
 */
export function sponsorshipStatementGroups(description: string): string[][] | undefined {
  const groups: string[][] = [];
  let followsQualificationHeading = false;

  for (const paragraph of joinListParagraphs(description.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n+/))) {
    const lines = paragraph.split("\n").map((line) => line.trim()).filter(Boolean);
    const plainEntries = followsQualificationHeading && isQualificationList(lines) ? lines : [paragraph];
    const entries = listMarker.test(paragraph) ? flatListEntries(paragraph) : plainEntries;
    if (!entries && sponsorshipMention.test(paragraph)) return undefined;

    groups.push(...(entries ?? []).map(splitStatements).filter((statements) => statements.length > 0));
    followsQualificationHeading = lines.length === 1
      && qualificationHeading.test(sponsorshipMatchText(lines.join()));
  }
  return groups;
}

/** Blank lines can separate parent and child list items, not just paragraphs. */
function joinListParagraphs(paragraphs: string[]) {
  const joined: string[] = [];
  for (const paragraph of paragraphs) {
    const previous = joined.at(-1) ?? "";
    const isList = listMarker.test(paragraph);
    const continuesList = listMarker.test(previous) && (isList || /^[ \t]+\S/.test(paragraph));
    const qualifiesClaim = isList && sponsorshipMention.test(previous);
    joined.push(continuesList || qualifiesClaim ? `${joined.pop()}\n\n${paragraph}` : paragraph);
  }
  return joined;
}

function isQualificationList(lines: string[]) {
  return lines.filter((line) => experienceItem.test(line)).length >= 2
    && lines.every((line) => qualificationItem.test(line) || classifySponsorshipStatement(sponsorshipMatchText(line)));
}

function splitStatements(entry: string) {
  return entry.split(statementBreak).map((text) => text.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/**
 * Nested lists and lists qualifying a preceding offer need hierarchical meaning.
 * They return undefined instead of detaching a restriction from its parent claim.
 */
function flatListEntries(paragraph: string) {
  const lines = paragraph.split("\n").filter((line) => line.trim());
  const rootDepth = Math.min(...lines.filter((line) => listMarker.test(line)).map(indentation));
  const isNested = lines.some((line) => indentation(line) > rootDepth);
  const [preamble = "", ...entries] = paragraph.split(listMarker);
  return isNested || sponsorshipMention.test(sponsorshipMatchText(preamble)) ? undefined : [preamble, ...entries];
}

function indentation(line: string) {
  return line.replace(/\t/g, "    ").search(/[^ ]/);
}
