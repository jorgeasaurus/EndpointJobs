import { repairJobDescription } from "../../src/lib/job-description";

const descriptionMinLength = 420;
const descriptionMaxLength = 12_000;
const summaryMaxLength = 260;

const namedEntities: Record<string, string> = {
  lt: "<",
  gt: ">",
  quot: '"',
  nbsp: " ",
  mdash: "-",
  ndash: "-"
};

const markupElementNames = new Set(`a abbr address area article aside audio b base bdi bdo blockquote body br button
  canvas caption cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset
  figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd
  label legend li link main map mark menu meta meter nav noscript object ol optgroup option output p picture
  pre progress q rp rt ruby s samp script search section select slot small source span strong style sub summary
  sup table tbody td template textarea tfoot th thead time title tr track u ul var video wbr acronym applet
  basefont big center dir font frame frameset marquee nobr noembed noframes param plaintext rb rtc strike tt xmp
  svg animate animatemotion animatetransform circle clippath defs desc discard ellipse feblend fecolormatrix
  fecomponenttransfer fecomposite feconvolvematrix fediffuselighting fedisplacementmap fedistantlight
  fedropshadow feflood fefunca fefuncb fefuncg fefuncr fegaussianblur feimage femerge femergenode femorphology
  feoffset fepointlight fespecularlighting fespotlight fetile feturbulence filter foreignobject g hatch hatchpath
  image line lineargradient marker mask metadata mpath path pattern polygon polyline radialgradient rect set stop
  switch symbol text textpath tspan use view math annotation annotation-xml maction merror mfenced mfrac mi
  mmultiscripts mn mo mover mpadded mphantom mprescripts mroot mrow ms mspace msqrt mstyle msub msubsup msup
  mtable mtd mtext mtr munder munderover semantics`
  .split(/\s+/));

const blockElements = "(?:p|div|section|article|header|footer|h[1-6]|tr|table|blockquote)";
const closingBlockTag = new RegExp(`</${blockElements}>`, "gi");
const openingBlockTag = new RegExp(`<${blockElements}[^>]*>`, "gi");

export function getString(value: unknown) {
  return typeof value === "string" || typeof value === "number" ? String(value) : undefined;
}

export function cleanText(value: unknown) {
  return decodeEntities(String(value ?? "")).replace(/\s+/g, " ").trim();
}

export function normalizeSearchText(value: string) {
  return cleanText(value).toLowerCase();
}

export function formatSlugLabel(value: unknown) {
  return cleanText(value)
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export function cleanUrl(value: string | undefined) {
  return URL.parse(value ?? "")?.href;
}

export function containsAlias(haystack: string, alias: string) {
  const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(haystack);
}

export function hasAnyAlias(haystack: string, aliases: readonly string[]) {
  return aliases.some((alias) => containsAlias(haystack, alias));
}

export function summarize(value: string) {
  // RemoteOK appends an anti-spam instruction to its descriptions.
  return clip(cleanText(value.replace(/Please mention the word[\s\S]*/, "")), summaryMaxLength);
}

export function normalizeDescription(value: string | undefined, format: "html" | "text" = "html") {
  const text = format === "text" ? value ?? "" : stripHtml(value ?? "");
  const formatted = repairJobDescription(cleanMultilineText(text));
  return cleanText(formatted).length < descriptionMinLength ? undefined : clip(formatted, descriptionMaxLength);
}

export function stripHtml(value: string) {
  let listDepth = 0;
  return restoreEscapedPlaceholders(decodeEntities(protectEscapedPlaceholders(value))
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<(\/?)(ul|ol|li)\b[^>]*>/gi, (_tag, closing: string, element: string) => {
      if (element.toLowerCase() === "li") {
        return closing ? "\n" : `\n${"  ".repeat(Math.max(0, listDepth - 1))}- `;
      }
      listDepth = Math.max(0, listDepth + (closing ? -1 : 1));
      return "\n";
    })
    .replace(closingBlockTag, "\n")
    .replace(openingBlockTag, "\n")
    .replace(/<[^>]+>/g, " "));
}

/** Private-use characters stand in for escaped angle brackets that are text, such as `&lt;device&gt;`. */
function protectEscapedPlaceholders(value: string) {
  return value
    .replace(
      /(?:&lt;|&#(?:x0*3c|0*60);)(\/?)([a-z][\w-]*)([^<>]*?)(?:&gt;|&#(?:x0*3e|0*62);)/gi,
      (_encoded, closing: string, name: string, suffix: string) => {
        const isMarkup = markupElementNames.has(name.toLowerCase()) || name.includes("-") || suffix.trim() !== "";
        return isMarkup ? `<${closing}${name}${suffix}>` : `\uE000${closing}${name}\uE001`;
      }
    )
    .replace(/&lt;|&#(?:x0*3c|0*60);/gi, "\uE002")
    .replace(/&gt;|&#(?:x0*3e|0*62);/gi, "\uE003");
}

function restoreEscapedPlaceholders(value: string) {
  return value
    .replace(/\uE000(\/?[a-z][\w-]*)\uE001/gi, "<$1>")
    .replace(/\uE002/g, "<")
    .replace(/\uE003/g, ">");
}

function decodeEntities(value: string) {
  return value
    // Ampersands first, so double-escaped entities decode too.
    .replace(/&amp;/gi, "&")
    .replace(/&(lt|gt|quot|nbsp|mdash|ndash);/gi, (entity, name: string) => namedEntities[name.toLowerCase()] ?? entity)
    .replace(/&#(?:x([0-9a-f]+)|([0-9]+));/gi, (_entity, hex: string | undefined, decimal: string) =>
      decodeCodePoint(hex === undefined ? Number.parseInt(decimal, 10) : Number.parseInt(hex, 16)));
}

function decodeCodePoint(codePoint: number) {
  const isInvalid = codePoint === 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff);
  if (isInvalid) return "\uFFFD";
  return String.fromCodePoint(codePoint).replace(/[\u2013\u2014]/, "-");
}

/** Collapses spacing inside lines but keeps indentation, which marks nested lists. */
function cleanMultilineText(value: string) {
  return decodeEntities(value)
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd().replace(/^([ \t]+)|[^\S\n]+/g, (_space, indentation: string | undefined) =>
      indentation?.replace(/\t/g, "    ") ?? " "))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "");
}

function clip(value: string, maxLength: number) {
  if (value.length <= maxLength) return value;
  const cut = value.slice(0, maxLength - 3).trimEnd();
  const lastWhitespace = cut.search(/\s+\S*$/);
  const keepsMostOfTheText = lastWhitespace >= Math.floor((maxLength - 3) * 0.72);
  return `${keepsMostOfTheText ? cut.slice(0, lastWhitespace) : cut}...`;
}
