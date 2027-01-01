import { usStateCodes } from "@/lib/location-context";

export type DescriptionBlock =
  | { type: "paragraph"; text: string }
  | { type: "heading"; text: string }
  | { type: "list"; items: string[] };

// Mixed-case names that must not be split. Longest first, so "iPadOS" wins over "iPad".
const protectedTerms = [
  "ActiveDirectory", "AppStore", "AutoPilot", "Autopilot", "CarbonBlack", "CrowdStrike", "DevSecOps", "DevOps",
  "GitHub", "GitLab", "GraphAPI", "JavaScript", "LinkedIn", "MLOps", "OneDrive", "OneNote", "OpenID", "PowerApps",
  "PowerBI", "PowerShell", "ServiceNow", "SharePoint", "TeamViewer", "TypeScript", "VSCode", "YouTube",
  "eDiscovery", "iCloud", "iPadOS", "iPhone", "iPad", "macOS", "osQuery", "pfSense", "swiftDialog", "tvOS",
  "visionOS", "watchOS", "iOS"
].sort((left, right) => right.length - left.length);

// Names whose first letters run into a capitalized word. Earlier refreshes stored
// these with a line break in the middle ("NBC\nUniversal"), so repair rejoins them.
const brokenNamePattern = new RegExp(`(?<![A-Za-z0-9])(?:${[
  "AIOps", "CMPivot", "COREtec", "FLEXlm", "FSLogix", "GOBankingRates", "HCLTech", "IBMers", "IBMer", "IOKit",
  "JPMorgan", "NBCUniversal", "NIPRNet", "NSXPCConnection", "OSQuery", "RESTful", "SELinux", "SIPRNet",
  "TEKsystems", "VBScript", "VMWare", "XCTest", "osQuery", "pfSense", "swiftDialog"
].map((name) => name.replace(/^(?:[A-Z]+|[a-z]+)(?=[A-Z][a-z])/, "$&\n")).join("|")})`, "g");

const clauseStarters = [
  "Ability", "Compliance", "Duration", "Experience", "Familiarity", "Full", "Hands", "Join", "Knowledge",
  "Location", "Must", "Our", "Proficiency", "Proficient", "Required", "Requirements", "Responsibilities",
  "Reverse", "Skill", "Skills", "Strong", "Support", "The", "This", "Treat", "Visa", "We", "Wireless", "You", "Your"
].join("|");

// Capitals that end a phrase. A new sentence or item can start right after them,
// unlike the capitals that open a name such as NBCUniversal.
const phraseEndings = [
  "ABOUT", "DETAILS", "DUTIES", "FIELD", "HOURS", "OFFER", "OTHER", "PERKS", "ROLE", "SALARY", "SKILLS", "SUMMARY",
  "TOOLS", "CMMC", "DHCP", "ITIL", "MECM", "SCCM", "SCIM"
].join("|");

const stateCodes = usStateCodes.join("|").toUpperCase();

const capitalizedWord = "(?=[A-Z][a-z]{2,}(?:[^A-Za-z]|$))";

/** Places where a provider dropped the line break between two clauses, in the order they are repaired. */
const joinedClausePatterns = [
  /[〕】](?=[A-Z])/g,
  /\)(?=[A-Z][a-z])/g,
  new RegExp(`(?:^|[^A-Za-z0-9])[a-z][a-z'-]*[a-z]${capitalizedWord}`, "g"),
  new RegExp(`, (?:${stateCodes})${capitalizedWord}`, "g"),
  new RegExp(`(?:^|[^A-Za-z0-9])(?:[A-Z]{8,}|${phraseEndings})${capitalizedWord}`, "g"),
  new RegExp(`(?:^|[^A-Za-z0-9])[A-Z]{2,}(?=(?:${clauseStarters})(?:[^A-Za-z]|$))`, "g"),
  /\uE001(?=[A-Z])/g
];

const placeholderPatterns = [
  /〔[^〕]*〕/g,
  /【[^】]*】/g,
  /\{\{[^{}]*\}\}/g,
  /\[(?:placeholder|insert(?:\s+here)?|your actual|tbd|todo|xxx)[^\]]*\]/gi
];

const htmlMarkupPattern =
  /<\/?(?:a|br|div|em|h[1-6]|iframe|li|object|ol|p|script|section|span|strong|style|table|td|tr|ul)\b/i;

export function repairJobDescription(value: string) {
  const withoutMarkup = (htmlMarkupPattern.test(value) ? stripJobHtml(value) : value)
    .replace(brokenNamePattern, (name) => name.replace("\n", ""));
  const found: string[] = [];
  const text = protectedTerms.reduce(
    (current, term) => current.replaceAll(term, () => `\uE000${found.push(term) - 1}\uE001`),
    removeSpaceBeforePossessive(withoutMarkup)
  );

  const clauses = joinedClausePatterns.reduce((joined, pattern) => joined.replace(pattern, "$&\n"), text);

  return placeholderPatterns
    .reduce((filled, pattern) => filled.replace(pattern, ""), clauses)
    .replace(/\uE000(\d+)\uE001/g, (_token, index: string) => found[Number(index)] ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map(tidyLine)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "");
}

/** Collapses spaces, but keeps the indent of a nested item. */
function tidyLine(line: string) {
  const body = line.replace(/[^\S\n]+/g, " ").trim();
  if (!body) return "";
  const indent = line.slice(0, line.search(/[^ \t]/)).replace(/\t/g, "    ");
  return `${indent}${body}`;
}

function removeSpaceBeforePossessive(value: string) {
  return value.replace(/ (?=[’']s\b)/g, "");
}

/** Elements that go with their content, in this order, because one can hold the tag of another as text. */
const removedElements = ["script", "style", "iframe", "object"]
  .map((tag) => new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>`, "gi"));

function stripJobHtml(value: string) {
  return removedElements.reduce((html, element) => html.replace(element, ""), value)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/(?:p|div|h[1-6]|ul|ol|li|tr|section|table)>/gi, "\n")
    .replace(/<(?:p|div|h[1-6]|ul|ol|tr|section|table)\b[^>]*>/gi, "\n")
    .replace(/<\/?[a-z][^>\n]*>/gi, "");
}

const summaryLabels = [
  "Company Overview", "Job Description", "Job Overview", "Job Summary", "Job Title", "Position Summary",
  "Role Overview", "Department", "Description", "Overview", "Qualifications", "Requirements", "Responsibilities",
  "Summary"
].join("|");
const joinedLabelPatterns = [
  new RegExp(`[a-z)](?=(?:${summaryLabels})(?:[A-Z:]|\\s|$))`, "g"),
  /[a-z)\d](?=(?:(?:Employment |Job )?(?:Location|Type)|Reports To|Company):|About the |We [Aa]re )/g,
  new RegExp(`\\b(?:${summaryLabels})(?=[A-Z][A-Za-z]|I\\b)`, "g"),
  /[a-z]:(?=[A-Z][a-z])/g
];

/** Adds the spaces that providers drop between a label and the words beside it. */
export function repairSummaryText(value: string) {
  return removeSpaceBeforePossessive(
    joinedLabelPatterns.reduce((text, pattern) => text.replace(pattern, "$& "), value)
  );
}

const bulletPattern = /^(?:[-*•]|\d+[.)])\s+/;
const loneMarkerPattern = /^[-*•]$/;

export function toDescriptionBlocks(value: string): DescriptionBlock[] {
  const sections = readSections(value);
  const blocks = sections.flatMap((lines, index) =>
    isBulletSection(lines) ? [toList(lines)] : partitionSection(lines, firstLineAfter(sections, index))
  );
  return dropRepeatedIntro(blocks.filter((block) => block.type === "list" || block.text.length > 0));
}

/** The lines between blank lines. Bullets that blank lines separate become one section. */
function readSections(value: string) {
  const written = value
    .split(/\n{2,}/)
    .map((section) => joinWrappedLines(section.split("\n").map((line) => line.trim()).filter(Boolean)))
    .filter((lines) => lines.length > 0);
  const sections: string[][] = [];
  let openList: string[] | undefined;

  for (const [index, lines] of written.entries()) {
    if (isLoneMarker(lines)) continue;
    const isMarked = isLoneMarker(written[index - 1]) && isBareItem(lines, firstLineAfter(written, index));
    const section = isMarked ? lines.map((line) => `- ${line}`) : lines;
    const isList = isBulletSection(section);
    if (isList && openList) {
      openList.push(...section);
    } else {
      sections.push(section);
      openList = isList ? section : undefined;
    }
  }

  return sections;
}

function isLoneMarker(lines: readonly string[] | undefined) {
  return lines?.length === 1 && lines.every((line) => loneMarkerPattern.test(line));
}

function isBareItem(lines: readonly string[], following: string) {
  return lines.length === 1
    && lines.every((line) => !bulletPattern.test(line) && !isDescriptionHeading(line, following));
}

/** A line that starts in lowercase continues a bullet or a long line that did not end. */
function joinWrappedLines(lines: string[]) {
  const joined: string[] = [];

  for (const line of lines) {
    const previous = joined.at(-1) ?? "";
    const continues = /^[a-z]/.test(line)
      && /[A-Za-z0-9,&)-]$/.test(previous)
      && (bulletPattern.test(previous) || previous.length >= 60);
    if (loneMarkerPattern.test(previous) && !bulletPattern.test(line)) joined.splice(-1, 1, `- ${line}`);
    else if (continues) joined.splice(-1, 1, `${previous}${previous.endsWith("-") ? "" : " "}${line}`);
    else joined.push(line);
  }

  return joined;
}

function isBulletSection(lines: readonly string[]) {
  return lines.every((line) => bulletPattern.test(line));
}

function firstLineAfter(sections: readonly string[][], index: number) {
  for (let next = index + 1; next < sections.length; next += 1) {
    const line = sections[next]?.find((candidate) => !loneMarkerPattern.test(candidate));
    if (line !== undefined) return line;
  }
  return "";
}

function partitionSection(lines: readonly string[], afterSection: string): DescriptionBlock[] {
  const blocks: DescriptionBlock[] = [];
  let items: string[] = [];

  for (const [index, line] of lines.entries()) {
    if (isDescriptionHeading(line, lines[index + 1] ?? afterSection)) {
      blocks.push(...toItemBlocks(items), toHeading(line));
      items = [];
    } else {
      items.push(line);
    }
  }
  return [...blocks, ...toItemBlocks(items)];
}

function toItemBlocks(items: readonly string[]): DescriptionBlock[] {
  const heading = trailingSectionHeading(items);
  if (heading !== undefined) return [...toBodyBlocks(items.slice(0, -1)), toHeading(heading)];
  return toBodyBlocks(items);
}

function toBodyBlocks(items: readonly string[]): DescriptionBlock[] {
  if (items.length > 1) return [toList(items)];
  return items.map((item) => ({ type: "paragraph", text: stripBullet(item) }));
}

function trailingSectionHeading(items: readonly string[]) {
  if (items.length < 2) return undefined;
  const [previous = "", last = ""] = items.slice(-2).map(stripBullet);
  const isShortLabel = last.length <= 24 && !/[,:.]/.test(last) && last.split(/\s+/).length <= 4;
  return isShortLabel && previous.length >= last.length + 20 && isHeadingShape(last) ? last : undefined;
}

/** Some sources open with a paragraph and then repeat it at the start of the next one. */
function dropRepeatedIntro(blocks: DescriptionBlock[]) {
  const [first, second] = blocks;
  if (first?.type !== "paragraph" || second?.type !== "paragraph" || first.text.length < 40) return blocks;
  const intro = first.text.replace(/(?:\.{3}|…)$/, "").trimEnd();
  return second.text.length > first.text.length && second.text.startsWith(intro) ? blocks.slice(1) : blocks;
}

export function isDescriptionHeading(value: string, following = "") {
  const line = value.trim();
  const next = stripBullet(following);
  return next.length > line.length && !loneMarkerPattern.test(next) && isHeadingShape(line);
}

/** Text that starts, ends or reads like a sentence, a list item or a job attribute. */
const notHeadingPatterns = [
  bulletPattern,
  /^[^A-Z0-9("]/,
  /[.!?]$|[;,]|\.\s/,
  /^(?:Must|Should|Please)\s+[a-z]/,
  /^\d+\+?\s+years?\b/i,
  /^(?:full|part)[ -]time:?$/i,
  /^(?:remote|hybrid|on-?site)(?:\s*[-–—]\s+(?!:$)\S.*|\s+(?:role|position|work(?:\s+arrangement)?))?:?$/i
];

function isHeadingShape(line: string) {
  const words = line.split(/\s+/);
  if (!line || line.length > 72 || words.length > 8) return false;
  if (notHeadingPatterns.some((pattern) => pattern.test(line))) return false;
  return line.endsWith(":") || words.length < 5 || words.slice(1).some((word) => /[A-Z]/.test(word));
}

function toHeading(line: string): DescriptionBlock {
  return { type: "heading", text: line.replace(/:$/, "").trim() };
}

function toList(lines: readonly string[]): DescriptionBlock {
  return { type: "list", items: lines.map(stripBullet) };
}

function stripBullet(value: string) {
  return value.replace(bulletPattern, "").trim();
}
