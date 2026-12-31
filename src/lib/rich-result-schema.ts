import { countriesNamedIn, countryNamed, trailingCountryName } from "@/lib/countries";
import {
  getUsStateSuffix,
  isAmbiguousPanamaCity,
  isExplicitUsStateName,
  isUsPlaceWithForeignName,
  usStateCodes
} from "@/lib/location-context";
import { hasGermanLocationEvidence } from "@/lib/map-location";
import { foldTokens, normalizeText } from "@/lib/text";
import { getJobWorkplace } from "@/lib/workplace";
import type { Job } from "@/types/job";

// Google requires ~1000+ characters of complete description text before a
// JobPosting rich result is eligible.
const richResultDescriptionFloor = 1000;

/**
 * A job qualifies for `JobPosting` rich results only when its description is
 * complete and unattributed to a partner, and it is either tied to a single
 * physical location or remote within named countries.
 */
export function isRichResultEligible(job: Job) {
  const description = normalizeText(job.description ?? "");
  if (job.termsProfile !== "public-api" || description.length < richResultDescriptionFloor) return false;
  if (/(?:\.\.\.|…)$/.test(description)) return false;
  if (getJobWorkplace(job) === "Remote") return remoteApplicantCountries(job).length > 0;
  return !/[;|]|^\s*remote\b/i.test(job.location);
}

/**
 * Country codes a remote job hires in. Google needs at least one, and it must
 * not overstate who can apply, so any other place in the listing text (a city,
 * "West Coast", a bare "Remote") yields none.
 */
export function remoteApplicantCountries(job: Job): string[] {
  if (getJobWorkplace(job) !== "Remote") return [];

  const codes = job.location
    .replace(/\bU\.S\.(?:A\.)?/gi, "US")
    .split(/[;|(),/]|\s-\s/)
    .map((part) => foldTokens(part.replace(/\bremote\b/gi, " ")))
    .filter(Boolean)
    .map((place) => countryNamed(place)?.code);
  const known = codes.filter((code) => code !== undefined);
  return known.length === codes.length ? [...new Set(known)] : [];
}

// DE is Germany's code as well as Delaware's, so it needs its own evidence.
const upperCaseUsState = new RegExp(
  `\\b(?:${usStateCodes.filter((code) => code !== "de").join("|").toUpperCase()})\\b`
);

export function inferAddressCountry({ location, mapLocation }: Pick<Job, "location" | "mapLocation">) {
  const listed = foldTokens(location);
  if (isUsPlaceWithForeignName(listed)) return "US";

  const fullText = `${location} ${mapLocation?.label ?? ""}`;
  const state = getUsStateSuffix(listed);
  const named = namedCountryCode(fullText, state !== undefined && state !== "de");
  if (named) return named;
  if (upperCaseUsState.test(fullText)) return "US";
  const endsWithDe = [listed, foldTokens(fullText)].some((text) => getUsStateSuffix(text) === "de");
  if (!endsWithDe && !/\bDE\b/.test(fullText)) return undefined;
  return hasGermanLocationEvidence(location, mapLocation) ? "DE" : "US";
}

function namedCountryCode(text: string, endsWithUsState: boolean) {
  const country = countriesNamedIn(text).find(({ code }) =>
    code !== "PA" || endsWithUsState || !isAmbiguousPanamaCity(foldTokens(text)));
  return endsWithUsState && country?.usStateWins === "everywhere" ? "US" : country?.code;
}

// Bare Basel and Appenzell name two cantons, so they are not explicit.
const swissCantons = new Set([
  "zurich", "bern", "berne", "luzern", "lucerne", "uri", "schwyz", "obwalden", "nidwalden", "glarus", "zug",
  "fribourg", "freiburg", "solothurn", "basel stadt", "basel landschaft", "baselland", "schaffhausen",
  "appenzell ausserrhoden", "appenzell innerrhoden", "st gallen", "sankt gallen", "graubunden", "grisons",
  "grigioni", "aargau", "thurgau", "ticino", "tessin", "vaud", "valais", "wallis", "neuchatel", "geneve",
  "geneva", "genf", "jura"
]);

// A token that is both a city and a state or canton. Alone, it stays a locality.
const ambiguousCityRegions = new Set([
  "new york", "washington", "zurich", "bern", "berne", "luzern", "lucerne", "zug", "fribourg", "freiburg",
  "solothurn", "schaffhausen", "st gallen", "sankt gallen", "geneve", "geneva", "neuchatel", "schwyz",
  "glarus", "genf"
]);

const unitedStatesPattern = /^(?:usa?|u\.s\.?|u\.s\.a\.?)$/i;
const plainPlacePattern = /^[\p{L}\p{M}\s.'’-]+$/u;
const endsInLetterPattern = /^[\p{L}\p{M}\s.'’-]*\p{L}$/u;

type PostalAddress = {
  "@type": "PostalAddress";
  addressCountry: string;
  addressLocality?: string;
  addressRegion?: string;
};

/**
 * Builds the address from the listing text. A bare US city takes its state from
 * the map pin, but only when the pin names that same city.
 */
export function jobPostingAddress(location: string, addressCountry: string, mapLabel?: string): PostalAddress {
  const address = parseListingAddress(location, addressCountry);
  if (!mapLabel || addressCountry !== "US" || address.addressRegion || !address.addressLocality) return address;

  const { addressLocality, addressRegion } = parseListingAddress(mapLabel, addressCountry);
  if (!addressLocality || !addressRegion) return address;
  const isSameCity = foldTokens(addressLocality) === foldTokens(address.addressLocality);
  return isSameCity ? { ...address, addressRegion } : address;
}

function parseListingAddress(location: string, addressCountry: string): PostalAddress {
  // Ashby writes "Denver, CO - US".
  const text = normalizeText(location).replace(/, ([A-Z]{2}) - US$/, ", $1, US");
  const wholeText = cityAddress(addressCountry, text);
  const parts = splitListing(text, addressCountry);
  const isRegion = (part: string) =>
    isExplicitRegion(part, addressCountry) || (addressCountry === "US" && isDistrictOfColumbia(part));
  const [region, secondRegion] = parts.filter(isRegion);
  const [place, secondPlace] = parts.filter((part) => !isRegion(part));

  if (parts.includes("") || secondPlace !== undefined) return wholeText;
  if (place === undefined) return regionOnlyAddress(parts, addressCountry) ?? wholeText;
  if (region === undefined) return { "@type": "PostalAddress", addressCountry, addressLocality: place };

  const isCityFirst = parts[0] === region && ambiguousCityRegions.has(foldTokens(region));
  return secondRegion !== undefined || isCityFirst || isUnclearPlace(place, addressCountry)
    ? wholeText
    : { "@type": "PostalAddress", addressCountry, addressLocality: place, addressRegion: region };
}

/** The comma-separated parts, without a country at the end. */
function splitListing(text: string, addressCountry: string) {
  const parts = text.split(",").map((part) => part.trim());
  parts.push(...splitTrailingCountry(parts.pop() ?? "", addressCountry));
  if (isAddressCountryName(parts.at(-1) ?? "", addressCountry)) parts.pop();
  return parts;
}

function regionOnlyAddress(regions: readonly string[], addressCountry: string): PostalAddress | undefined {
  const [region, secondRegion] = regions;
  if (region === undefined) return { "@type": "PostalAddress", addressCountry };
  if (secondRegion !== undefined) {
    return regions.length === 2 ? cityInSameNamedRegion(region, secondRegion, addressCountry) : undefined;
  }
  return ambiguousCityRegions.has(foldTokens(region))
    ? cityAddress(addressCountry, region)
    : { "@type": "PostalAddress", addressCountry, addressRegion: region };
}

function cityAddress(addressCountry: string, addressLocality: string, addressRegion?: string): PostalAddress {
  return {
    "@type": "PostalAddress",
    addressLocality,
    ...(addressRegion ? { addressRegion } : {}),
    addressCountry
  };
}

// "New York, NY", "Washington, District of Columbia", "D.C., Washington" and "Luzern, Luzern".
function cityInSameNamedRegion(first: string, second: string, addressCountry: string) {
  const [city, region] = isDistrictOfColumbia(first) ? [second, first] : [first, second];
  const foldedCity = foldTokens(city);
  const foldedRegion = foldTokens(region);
  const isSameName = foldedCity === "washington"
    ? isDistrictOfColumbia(region) || foldedRegion === "district of columbia"
    : (foldedCity === "new york" && foldedRegion === "ny")
      || (foldedCity === foldedRegion && ambiguousCityRegions.has(foldedCity));
  return isSameName ? cityAddress(addressCountry, city, region) : undefined;
}

/** Splits "CA United States" into its region and country. */
function splitTrailingCountry(part: string, addressCountry: string) {
  const country = trailingCountryName(foldTokens(part));
  if (!country || !plainPlacePattern.test(part)) return [part];
  const words = part.split(" ");
  const countryStart = words.length - country.split(" ").length;
  const region = words.slice(0, countryStart).join(" ");
  return isExplicitRegion(region, addressCountry) ? [region, words.slice(countryStart).join(" ")] : [part];
}

/** Whether a place has other symbols, or starts with a spelling of the country such as "U.S.A" or "USA East". */
function isUnclearPlace(place: string, addressCountry: string) {
  if (!plainPlacePattern.test(place) || unitedStatesPattern.test(place)) return true;
  const words = place.split(" ");
  const starts = words.map((_, index) => words.slice(0, index + 1).join(" "));
  if ([...starts, place.replace(/\.+$/, "")].some((start) => isAddressCountryName(start, addressCountry))) return true;

  const letters = place.replace(/[^a-z]/gi, "").toLowerCase();
  return addressCountry === "US"
    && (/^usa./.test(letters) || (/^usa?$/.test(letters) && place.includes(".")));
}

function isAddressCountryName(part: string, addressCountry: string) {
  if (addressCountry === "US" && unitedStatesPattern.test(part)) return true;
  if (!endsInLetterPattern.test(part)) return false;
  const folded = foldTokens(part);
  return countryNamed(folded)?.code === addressCountry || folded === addressCountry.toLowerCase();
}

function isDistrictOfColumbia(part: string) {
  return /^d\.?c\.?$/i.test(part.replace(/\s+/g, ""));
}

function isExplicitRegion(part: string, addressCountry: string) {
  if (addressCountry === "US") {
    const state = part.toLowerCase();
    return usStateCodes.includes(state) || isExplicitUsStateName(state);
  }
  return addressCountry === "CH" && endsInLetterPattern.test(part) && swissCantons.has(foldTokens(part));
}

const employmentTypes = new Map([
  ["fulltime", "FULL_TIME"],
  ["permanent", "FULL_TIME"],
  ["parttime", "PART_TIME"],
  ["contract", "CONTRACTOR"],
  ["freelance", "CONTRACTOR"],
  ["internship", "INTERN"]
]);

export function normalizeEmploymentType(value: string) {
  return employmentTypes.get(value.toLowerCase().replace(/[_\s-]+/g, "")) ?? "OTHER";
}

export function formatDescriptionAsHtml(value: string) {
  const escaped = value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
  return escaped
    .split("\n")
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${paragraph}</p>`)
    .join("");
}
