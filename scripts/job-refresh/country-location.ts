import { inferLocationCurrency } from "../../src/lib/job-trust";
import { hasUsLocationContext, isExplicitUsStateName } from "../../src/lib/location-context";
import { inferAddressCountry } from "../../src/lib/rich-result-schema";
import { foldTokens } from "../../src/lib/text";
import { resolveJobMapLocation } from "./map-location";
import { cleanText } from "./shared";

type CountryQualifier = {
  code: "ca" | "in" | "sg";
  currency: "CAD" | "INR" | "SGD";
  isoCode: "CA" | "IN" | "SG";
  label: "Canada" | "India" | "Singapore";
  pattern: RegExp;
  trailingCode: RegExp;
};

const countryQualifiers: Record<"ca" | "in" | "sg", CountryQualifier> = {
  ca: {
    code: "ca",
    currency: "CAD",
    isoCode: "CA",
    label: "Canada",
    pattern: /\bcanada\b/i,
    trailingCode: /(?:,\s*[Cc][Aa]|\s+CA)$/
  },
  in: {
    code: "in",
    currency: "INR",
    isoCode: "IN",
    label: "India",
    pattern: /\bindia\b/i,
    trailingCode: /(?:,\s*[Ii][Nn]|\s+IN)$/
  },
  sg: {
    code: "sg",
    currency: "SGD",
    isoCode: "SG",
    label: "Singapore",
    pattern: /\bsingapore\b/i,
    trailingCode: /(?:,\s*[Ss][Gg]|\s+SG)$/
  }
};

const expandedCountryLabels: Record<string, string> = {
  at: "Austria",
  au: "Australia",
  be: "Belgium",
  ca: "Canada",
  dk: "Denmark",
  fi: "Finland",
  gb: "United Kingdom",
  ie: "Ireland",
  in: "India",
  nl: "Netherlands",
  no: "Norway",
  nz: "New Zealand",
  pl: "Poland",
  pt: "Portugal",
  se: "Sweden",
  sg: "Singapore",
  za: "South Africa"
};

const canadianRegionCodes = new Set([
  "ab", "bc", "mb", "nb", "nl", "ns", "nt", "nu", "on", "pe", "qc", "sk", "yt"
]);

const canadianRegionNames = new Set([
  "alberta", "british columbia", "manitoba", "new brunswick",
  "newfoundland", "newfoundland and labrador", "northwest territories",
  "nova scotia", "nunavut", "ontario", "prince edward island", "quebec",
  "saskatchewan", "yukon"
]);

// Exclude bare "ontario" from 1-part rewrites so "Ontario, CA" (California) is
// never rewritten to "Ontario, Canada"; multi-part "Toronto, Ontario, CA" still
// qualifies via canadianRegionNames.
const knownCanadianPlaces = new Set([
  ...[...canadianRegionNames].filter((name) => name !== "ontario"),
  "brampton", "burnaby", "calgary", "edmonton", "gatineau", "halifax",
  "hamilton", "kanata", "kelowna", "kitchener", "laval", "markham",
  "mississauga", "montreal", "oakville", "ottawa", "quebec city", "regina",
  "richmond hill", "saskatoon", "st john s", "surrey", "toronto",
  "vancouver", "vaughan", "victoria", "waterloo", "winnipeg"
]);

// ISO 3166-2:IN state/UT codes (plus legacy OR and UK for Uttarakhand) that can
// appear in Indian locations and collide with US state or ISO country codes.
const indianRegionCodes = new Set([
  "an", "ap", "ar", "as", "br", "cg", "ch", "dd", "dh", "dl", "dn",
  "ga", "gj", "hp", "hr", "jh", "jk", "ka", "kl", "la", "ld", "mh",
  "ml", "mn", "mp", "mz", "nl", "od", "or", "pb", "py", "rj", "sk",
  "tg", "tn", "tr", "ts", "uk", "up", "ut", "wb"
]);

// Known Indian cities, states, and UTs where a 2-part "<Place>, IN" suffix can
// safely be expanded to India instead of risking an Indiana (US) rewrite.
const knownIndianPlaces = new Set([
  "ahmedabad", "andhra pradesh", "assam", "bangalore", "bengaluru", "bhopal",
  "bhubaneswar", "bihar", "chandigarh", "chennai", "chhattisgarh", "coimbatore",
  "dehradun", "delhi", "faridabad", "ghaziabad", "goa", "gujarat", "gurgaon",
  "gurugram", "haryana", "himachal pradesh", "hyderabad", "indore", "jaipur",
  "jharkhand", "karnataka", "kerala", "kochi", "kohima", "kolkata", "lucknow",
  "madhya pradesh", "madurai", "maharashtra", "mangalore", "mangaluru", "mohali",
  "mumbai", "mysore", "mysuru", "nagaland", "nagpur", "nashik", "navi mumbai",
  "new delhi", "noida", "odisha", "panaji", "patna", "pune", "punjab", "rajasthan",
  "rajkot", "surat", "tamil nadu", "telangana", "thane", "thiruvananthapuram",
  "trivandrum", "uttar pradesh", "uttarakhand", "vadodara", "vijayawada",
  "visakhapatnam", "west bengal"
]);

function matchCountryQualifier(value: string | undefined): CountryQualifier | undefined {
  const normalized = cleanText(value).toLowerCase();
  if (normalized === "ca" || normalized === "canada") return countryQualifiers.ca;
  if (normalized === "in" || normalized === "india") return countryQualifiers.in;
  if (normalized === "sg" || normalized === "singapore") return countryQualifiers.sg;
  return undefined;
}

export function resolveCountryQualifier(
  countryCode: string | undefined,
  countryName?: string | undefined
): CountryQualifier | undefined {
  return matchCountryQualifier(countryCode) ?? matchCountryQualifier(countryName);
}

export function formatQualifiedCountry(
  countryCode: string | undefined,
  countryName?: string | undefined
) {
  const named = cleanText(countryName);
  if (named) return named;

  const code = cleanText(countryCode);
  const qualifier = resolveCountryQualifier(code);
  if (qualifier) return qualifier.label;

  return expandedCountryLabels[code.toLowerCase()] ?? code;
}

export function joinUniqueLocationParts(parts: Array<string | undefined>) {
  const seen = new Set<string>();
  const unique: string[] = [];

  for (const part of parts) {
    const cleaned = cleanText(part);
    const key = cleaned.toLowerCase();
    if (!cleaned || seen.has(key)) continue;
    seen.add(key);
    unique.push(cleaned);
  }

  return unique.join(", ");
}

function stripTrailingRegionCode(value: string, regionCodes: ReadonlySet<string>) {
  const match = value.match(/^(.*),\s*([a-z]{2})$/i);
  if (!match) return value;
  const [, prefix, code] = match;
  if (!regionCodes.has(code.toLowerCase())) return value;
  const trimmedPrefix = cleanText(prefix);
  return trimmedPrefix || value;
}

function canRewriteIndiaTrailingCode(withoutCode: string) {
  const parts = withoutCode.split(",").map(cleanText).filter(Boolean);
  if (parts.length === 0) return false;

  if (parts.length >= 2) {
    return !parts.some((part) => {
      const folded = foldTokens(part);
      return /\b(?:county|parish)\b/i.test(part) || isExplicitUsStateName(folded);
    });
  }

  const folded = foldTokens(withoutCode);
  if (knownIndianPlaces.has(folded)) return true;

  const mapped = resolveJobMapLocation(withoutCode);
  return Boolean(mapped && countryQualifiers.in.pattern.test(mapped.label));
}

function canRewriteCanadaTrailingCode(withoutCode: string) {
  const parts = withoutCode.split(",").map(cleanText).filter(Boolean);
  if (parts.length === 0) return false;

  if (parts.length >= 2) {
    const hasUsMarker = parts.some((part) => {
      const folded = foldTokens(part);
      return /\b(?:county|parish)\b/i.test(part) || isExplicitUsStateName(folded);
    });
    if (hasUsMarker) return false;
    return parts.some((part) => {
      const folded = foldTokens(part);
      return canadianRegionCodes.has(folded) || canadianRegionNames.has(folded) || knownCanadianPlaces.has(folded);
    });
  }

  const folded = foldTokens(withoutCode);
  if (knownCanadianPlaces.has(folded)) return true;

  const mapped = resolveJobMapLocation(withoutCode);
  return Boolean(mapped && countryQualifiers.ca.pattern.test(mapped.label));
}

function conflictsWithTargetCountry(
  segment: string,
  withoutCode: string,
  hasTrailingCode: boolean,
  qualifier: CountryQualifier
) {
  if (qualifier.pattern.test(withoutCode)) {
    return false;
  }

  const mapLocation = resolveJobMapLocation(segment);
  if (mapLocation && !qualifier.pattern.test(mapLocation.label)) {
    return true;
  }

  if (qualifier.code === "in" && hasTrailingCode && !canRewriteIndiaTrailingCode(withoutCode)) {
    return true;
  }

  if (qualifier.code === "ca" && hasTrailingCode && !canRewriteCanadaTrailingCode(withoutCode)) {
    return true;
  }

  const candidateText = qualifier.code === "in"
    ? stripTrailingRegionCode(withoutCode, indianRegionCodes)
    : qualifier.code === "ca"
      ? stripTrailingRegionCode(withoutCode, canadianRegionCodes)
      : withoutCode;

  const inferredCountry = inferAddressCountry({ location: candidateText, mapLocation });
  if (inferredCountry && inferredCountry !== qualifier.isoCode) {
    return true;
  }

  const inferredCurrency = inferLocationCurrency(candidateText);
  if (inferredCurrency && inferredCurrency !== qualifier.currency) {
    return true;
  }

  return hasUsLocationContext(foldTokens(candidateText));
}

export function qualifyLocationSegments(
  segments: readonly string[],
  countryCode: string | undefined,
  countryName?: string | undefined
) {
  const cleanedSegments = segments.map(cleanText).filter(Boolean);
  const qualifier = resolveCountryQualifier(countryCode, countryName);
  if (!qualifier) {
    return cleanedSegments;
  }

  const analyzed = cleanedSegments.map((segment) => {
    const isBareCode = segment.toLowerCase() === qualifier.code;
    const hasTrailingCode = !isBareCode && qualifier.trailingCode.test(segment);
    const withoutCode = hasTrailingCode
      ? cleanText(segment.replace(qualifier.trailingCode, ""))
      : segment;
    const conflicts = !isBareCode
      && conflictsWithTargetCountry(segment, withoutCode, hasTrailingCode, qualifier);
    return { segment, isBareCode, hasTrailingCode, withoutCode, conflicts };
  });

  // If a multi-segment string already contains a different country or US state,
  // avoid blindly appending the job-level country to ambiguous segments.
  const isMixedCountryList = analyzed.length > 1 && analyzed.some((entry) => entry.conflicts);

  return analyzed.map(({ segment, isBareCode, hasTrailingCode, withoutCode, conflicts }) => {
    if (conflicts) return segment;
    if (isBareCode) return qualifier.label;
    if (!withoutCode) return qualifier.label;
    if (qualifier.pattern.test(withoutCode)) return withoutCode;
    if (isMixedCountryList && !hasTrailingCode) return segment;
    return `${withoutCode}, ${qualifier.label}`;
  });
}

export function qualifyLocationForCountry(
  location: string,
  countryCode: string | undefined,
  countryName?: string | undefined
) {
  return qualifyLocationSegments(location.split(";"), countryCode, countryName).join("; ");
}
