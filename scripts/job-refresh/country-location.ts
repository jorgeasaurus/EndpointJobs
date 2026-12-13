import { inferLocationCurrency } from "../../src/lib/job-trust";
import { hasUsLocationContext } from "../../src/lib/location-context";
import { inferAddressCountry } from "../../src/lib/rich-result-schema";
import { foldTokens } from "../../src/lib/text";
import { resolveJobMapLocation } from "./map-location";
import { cleanText } from "./shared";

type CountryQualifier = {
  code: "in" | "sg";
  currency: "INR" | "SGD";
  isoCode: "IN" | "SG";
  label: "India" | "Singapore";
  pattern: RegExp;
  trailingCode: RegExp;
};

const countryQualifiers: Record<"in" | "sg", CountryQualifier> = {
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

export function resolveCountryQualifier(
  countryCode: string | undefined,
  countryName?: string | undefined
): CountryQualifier | undefined {
  const code = cleanText(countryCode).toLowerCase();
  if (code === "in") return countryQualifiers.in;
  if (code === "sg") return countryQualifiers.sg;

  const name = cleanText(countryName).toLowerCase();
  if (name === "india") return countryQualifiers.in;
  if (name === "singapore") return countryQualifiers.sg;
  return undefined;
}

export function formatQualifiedCountry(
  countryCode: string | undefined,
  countryName?: string | undefined
) {
  const named = cleanText(countryName);
  if (named) return named;

  const code = cleanText(countryCode);
  const qualifier = resolveCountryQualifier(code);
  return qualifier ? qualifier.label : code;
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

function conflictsWithTargetCountry(
  segment: string,
  withoutCode: string,
  qualifier: CountryQualifier
) {
  const mapLocation = resolveJobMapLocation(segment);
  if (mapLocation && !qualifier.pattern.test(mapLocation.label)) {
    return true;
  }

  const inferredCountry = inferAddressCountry({ location: withoutCode, mapLocation });
  if (inferredCountry && inferredCountry !== qualifier.isoCode) {
    return true;
  }

  const inferredCurrency = inferLocationCurrency(withoutCode);
  if (inferredCurrency && inferredCurrency !== qualifier.currency) {
    return true;
  }

  return hasUsLocationContext(foldTokens(withoutCode));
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
    const conflicts = !isBareCode && conflictsWithTargetCountry(segment, withoutCode, qualifier);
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
