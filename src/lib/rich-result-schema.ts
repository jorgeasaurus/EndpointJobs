import type { Job } from "@/types/job";
import { foldTokens, normalizeText } from "@/lib/text";
import {
  getUsStateSuffix,
  isAmbiguousPanamaCity,
  isExplicitUsStateName,
  isJamaicaUsNeighborhood,
  isLaCanadaUsCity,
  isNewMexicoUsLocation
} from "@/lib/location-context";
import { hasGermanLocationEvidence } from "@/lib/map-location";
import { getJobWorkplace } from "@/lib/workplace";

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
  const hasCompleteDescription = Boolean(
    description &&
      description.length >= richResultDescriptionFloor &&
      !/(?:\.\.\.|…)$/.test(description) &&
      job.termsProfile === "public-api"
  );
  if (!hasCompleteDescription) return false;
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

  const places = job.location
    .replace(/\bU\.S\.(?:A\.)?/gi, "US")
    .split(/[;|(),/]|\s-\s/)
    .map((part) => foldTokens(part.replace(/\bremote\b/gi, " ")))
    .filter(Boolean);
  const codes = places.map((place) =>
    Object.keys(countryNamesByCode).find((code) => countryNamesByCode[code].has(place))
  );

  return codes.every((code) => code !== undefined) ? [...new Set(codes)] : [];
}

const usStatePattern =
  /\b(?:AL|AK|AZ|AR|CA|CO|CT|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b/;

const countryMatchers: Array<[RegExp, string]> = [
  [/\b(?:united states|usa|us)\b/i, "US"],
  [/\b(?:united kingdom|great britain|northern ireland|(?<!new )england|scotland|(?<!new south )wales|uk)\b/i, "GB"],
  [/\baustralia\b/i, "AU"],
  [/\bnew zealand\b/i, "NZ"],
  [/\bcanada\b/i, "CA"],
  [/\b(?:germany|deutschland)\b/i, "DE"],
  [/\bswitzerland\b/i, "CH"],
  [/\bfrance\b/i, "FR"],
  [/\b(?:spain|espana)\b/i, "ES"],
  [/\b(?:netherlands|nederland)\b/i, "NL"],
  [/\b(?:poland|polska)\b/i, "PL"],
  [/\b(?:denmark|danmark)\b/i, "DK"],
  [/\b(?:sweden|sverige)\b/i, "SE"],
  [/\b(?:finland|suomi)\b/i, "FI"],
  [/\b(?:norway|norge)\b/i, "NO"],
  [/\b(?:belgium|belgie|belgique)\b/i, "BE"],
  [/\b(?:(?<!northern )ireland|eire)\b/i, "IE"],
  [/\b(?:austria|osterreich)\b/i, "AT"],
  [/\bportugal\b/i, "PT"],
  [/\bsouth africa\b/i, "ZA"],
  [/\bindia\b/i, "IN"],
  [/\bsingapore\b/i, "SG"],
  [/\bitaly\b/i, "IT"],
  [/\bphilippines\b/i, "PH"],
  [/\bsouth korea\b/i, "KR"],
  [/\b(?:brazil|brasil)\b/i, "BR"],
  [/\bargentina\b/i, "AR"],
  [/\bchile\b/i, "CL"],
  [/\bcolombia\b/i, "CO"],
  [/\bperu\b/i, "PE"],
  [/\bnew mexico\b/i, "US"],
  [/\bmexico\b/i, "MX"],
  [/\bguatemala\b/i, "GT"],
  [/\bbelize\b/i, "BZ"],
  [/\bel salvador\b/i, "SV"],
  [/\bhonduras\b/i, "HN"],
  [/\bnicaragua\b/i, "NI"],
  [/\bcosta rica\b/i, "CR"],
  [/\bpanama\b/i, "PA"],
  [/\becuador\b/i, "EC"],
  [/\buruguay\b/i, "UY"],
  [/\bparaguay\b/i, "PY"],
  [/\bbolivia\b/i, "BO"],
  [/\b(?:dominican republic|republica dominicana)\b/i, "DO"],
  [/\bjamaica\b/i, "JM"],
  [/\b(?:puerto rico|pr)\b/i, "PR"]
];

const collidingCountryCodes = new Set([
  "GB", "NL", "PL", "DK", "SE", "FI", "NO", "BE", "IE", "AT", "PT", "NZ", "ZA",
  "BR", "PE", "CL", "CO", "MX", "PA", "GT", "BZ", "SV", "HN", "NI", "CR",
  "EC", "UY", "PY", "BO", "DO", "JM", "PR", "ES"
]);

export function inferAddressCountry(job: Pick<Job, "location" | "mapLocation">) {
  const foldedJobLocation = foldTokens(job.location);

  if (isNewMexicoUsLocation(foldedJobLocation)) {
    return "US";
  }

  if (isJamaicaUsNeighborhood(foldedJobLocation) || isLaCanadaUsCity(foldedJobLocation)) {
    return "US";
  }

  const location = `${job.location} ${job.mapLocation?.label ?? ""}`;
  const foldedLocation = foldDiacritics(location);
  const usStateSuffix = getUsStateSuffix(foldedJobLocation);
  // DE also denotes Germany; preserve explicit country evidence in this case.
  const usStateSuffixed = usStateSuffix !== undefined && usStateSuffix !== "de";

  for (const [pattern, countryCode] of countryMatchers) {
    if (!pattern.test(foldedLocation)) {
      continue;
    }

    if (usStateSuffixed && collidingCountryCodes.has(countryCode)) {
      return "US";
    }

    if (countryCode === "PA" && isAmbiguousPanamaCity(foldTokens(location))) {
      continue;
    }

    return countryCode;
  }

  if (usStatePattern.test(location)) {
    return "US";
  }

  // DE is Germany's ISO code as well as Delaware. Keep the generic Delaware
  // suffix as US unless shared map/country evidence identifies Germany.
  // Match an uppercase DE token or a trailing DE suffix so mid-string words
  // like "de" in "Rue de la Paix" are not treated as a country or US state.
  const foldedCombinedLocation = foldTokens(location);
  if (
    usStateSuffix === "de" ||
    getUsStateSuffix(foldedCombinedLocation) === "de" ||
    /\bDE\b/.test(location)
  ) {
    return hasGermanLocationEvidence(job.location, job.mapLocation) ? "DE" : "US";
  }

  return undefined;
}

function foldDiacritics(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
}

const countryNames = [
  "united states of america",
  "republica dominicana",
  "dominican republic",
  "northern ireland",
  "united kingdom",
  "united states",
  "great britain",
  "south africa",
  "new zealand",
  "south korea",
  "netherlands",
  "costa rica",
  "el salvador",
  "puerto rico",
  "switzerland",
  "osterreich",
  "svizzera",
  "nederland",
  "schweiz",
  "suisse",
  "philippines",
  "singapore",
  "deutschland",
  "argentina",
  "australia",
  "guatemala",
  "belgique",
  "portugal",
  "scotland",
  "honduras",
  "nicaragua",
  "colombia",
  "ecuador",
  "paraguay",
  "uruguay",
  "austria",
  "belgium",
  "danmark",
  "denmark",
  "england",
  "finland",
  "ireland",
  "sverige",
  "brasil",
  "brazil",
  "canada",
  "france",
  "germany",
  "jamaica",
  "mexico",
  "panama",
  "belgie",
  "belize",
  "bolivia",
  "espana",
  "norway",
  "poland",
  "polska",
  "sweden",
  "india",
  "italy",
  "norge",
  "spain",
  "suomi",
  "wales",
  "chile",
  "eire",
  "peru",
  "usa",
  "uk",
  "us",
  "pr"
].sort((left, right) => right.length - left.length);

const countryNamesByCode: Record<string, ReadonlySet<string>> = {
  US: new Set(["united states of america", "united states", "usa", "us"]),
  GB: new Set(["united kingdom", "great britain", "northern ireland", "england", "scotland", "wales", "uk"]),
  AU: new Set(["australia"]),
  NZ: new Set(["new zealand"]),
  CA: new Set(["canada"]),
  DE: new Set(["germany", "deutschland"]),
  CH: new Set(["switzerland", "schweiz", "suisse", "svizzera"]),
  FR: new Set(["france"]),
  ES: new Set(["spain", "espana"]),
  NL: new Set(["netherlands", "nederland"]),
  PL: new Set(["poland", "polska"]),
  DK: new Set(["denmark", "danmark"]),
  SE: new Set(["sweden", "sverige"]),
  FI: new Set(["finland", "suomi"]),
  NO: new Set(["norway", "norge"]),
  BE: new Set(["belgium", "belgie", "belgique"]),
  IE: new Set(["ireland", "eire"]),
  AT: new Set(["austria", "osterreich"]),
  PT: new Set(["portugal"]),
  ZA: new Set(["south africa"]),
  IN: new Set(["india"]),
  SG: new Set(["singapore"]),
  IT: new Set(["italy"]),
  PH: new Set(["philippines"]),
  KR: new Set(["south korea"]),
  BR: new Set(["brazil", "brasil"]),
  AR: new Set(["argentina"]),
  CL: new Set(["chile"]),
  CO: new Set(["colombia"]),
  PE: new Set(["peru"]),
  MX: new Set(["mexico"]),
  GT: new Set(["guatemala"]),
  BZ: new Set(["belize"]),
  SV: new Set(["el salvador"]),
  HN: new Set(["honduras"]),
  NI: new Set(["nicaragua"]),
  CR: new Set(["costa rica"]),
  PA: new Set(["panama"]),
  EC: new Set(["ecuador"]),
  UY: new Set(["uruguay"]),
  PY: new Set(["paraguay"]),
  BO: new Set(["bolivia"]),
  DO: new Set(["dominican republic", "republica dominicana"]),
  JM: new Set(["jamaica"]),
  PR: new Set(["puerto rico", "pr"])
};

// Bare Basel and Appenzell name two cantons, so they are not explicit.
const swissCantons = new Set([
  "zurich",
  "bern",
  "berne",
  "luzern",
  "lucerne",
  "uri",
  "schwyz",
  "obwalden",
  "nidwalden",
  "glarus",
  "zug",
  "fribourg",
  "freiburg",
  "solothurn",
  "basel stadt",
  "basel landschaft",
  "baselland",
  "schaffhausen",
  "appenzell ausserrhoden",
  "appenzell innerrhoden",
  "st gallen",
  "sankt gallen",
  "graubunden",
  "grisons",
  "grigioni",
  "aargau",
  "thurgau",
  "ticino",
  "tessin",
  "vaud",
  "valais",
  "wallis",
  "neuchatel",
  "geneve",
  "geneva",
  "genf",
  "jura"
]);

type PostalAddress = {
  "@type": "PostalAddress";
  addressCountry: string;
  addressLocality?: string;
  addressRegion?: string;
};

// A token that is both a city and a state or canton. Alone, it stays a locality.
const ambiguousCityRegions = new Set([
  "new york",
  "washington",
  "zurich",
  "bern",
  "berne",
  "luzern",
  "lucerne",
  "zug",
  "fribourg",
  "freiburg",
  "solothurn",
  "schaffhausen",
  "st gallen",
  "sankt gallen",
  "geneve",
  "geneva",
  "neuchatel",
  "schwyz",
  "glarus",
  "genf"
]);

/**
 * Builds the address from the listing text. A bare US city takes its state from
 * the map pin, but only when the pin names that same city.
 */
export function jobPostingAddress(
  location: string,
  addressCountry: string,
  mapLabel?: string
): PostalAddress {
  const address = parseListingAddress(location, addressCountry);
  if (!mapLabel || addressCountry !== "US" || address.addressRegion || !address.addressLocality) return address;

  const pin = parseListingAddress(mapLabel, addressCountry);
  if (!pin.addressRegion || !pin.addressLocality) return address;
  return foldTokens(pin.addressLocality) === foldTokens(address.addressLocality)
    ? { ...address, addressRegion: pin.addressRegion }
    : address;
}

function parseListingAddress(location: string, addressCountry: string): PostalAddress {
  // Ashby writes "Denver, CO - US".
  const trimmed = location.trim().replace(/\s+/g, " ").replace(/, ([A-Z]{2}) - US$/, ", $1, US");
  const commaParts = trimmed.split(",").map((part) => part.trim());
  if (commaParts.some((part) => part.length === 0)) {
    return {
      "@type": "PostalAddress",
      addressLocality: trimmed,
      addressCountry
    };
  }
  const rawParts = commaParts;
  const parts = rawParts.flatMap((part, index) => (
    index === rawParts.length - 1 ? splitTrailingCountry(part, addressCountry) : [part]
  ));
  const places: string[] = [];
  const regions: string[] = [];

  parts.forEach((part, index) => {
    const isLast = index === parts.length - 1;
    if (isLast && isAddressCountryName(part, addressCountry)) return;
    if (isDistrictOfColumbia(part) && addressCountry === "US") {
      regions.push(part);
      return;
    }
    if (isExplicitRegion(part, addressCountry)) {
      regions.push(part);
      return;
    }
    places.push(part);
  });

  const district = regions.find((part) => isDistrictOfColumbia(part));
  const washington = regions.find((part) => foldTokens(part) === "washington");
  if (places.length === 0 && district && washington && regions.length === 2) {
    return {
      "@type": "PostalAddress",
      addressLocality: washington,
      addressRegion: district,
      addressCountry
    };
  }

  if (places.length === 0 && regions.length === 2 && isCityInSameNamedRegion(regions[0], regions[1])) {
    return {
      "@type": "PostalAddress",
      addressLocality: regions[0],
      addressRegion: regions[1],
      addressCountry
    };
  }

  if (places.length === 1 && regions.length === 1 && ambiguousCityRegions.has(foldTokens(regions[0]))) {
    const regionIndex = parts.indexOf(regions[0]);
    const placeIndex = parts.indexOf(places[0]);
    if (regionIndex >= 0 && placeIndex >= 0 && regionIndex < placeIndex) {
      return {
        "@type": "PostalAddress",
        addressLocality: trimmed,
        addressCountry
      };
    }
  }

  if (
    places.length === 1
    && regions.length === 1
    && (
      !isPlainPlaceToken(places[0])
      || isRejectedCountrySuffix(places[0], addressCountry)
      || isCountryLikePlace(places[0], addressCountry)
    )
  ) {
    return {
      "@type": "PostalAddress",
      addressLocality: trimmed,
      addressCountry
    };
  }

  if (places.length > 1 || regions.length > 1) {
    return {
      "@type": "PostalAddress",
      addressLocality: trimmed,
      addressCountry
    };
  }

  if (places.length === 0 && regions.length === 1 && ambiguousCityRegions.has(foldTokens(regions[0]))) {
    return {
      "@type": "PostalAddress",
      addressLocality: regions[0],
      addressCountry
    };
  }

  return {
    "@type": "PostalAddress",
    addressCountry,
    ...(places.length === 1 ? { addressLocality: places[0] } : {}),
    ...(regions.length === 1 ? { addressRegion: regions[0] } : {})
  };
}

// "New York, NY", "Washington, District of Columbia" and "Luzern, Luzern".
function isCityInSameNamedRegion(city: string, region: string) {
  const foldedCity = foldTokens(city);
  const foldedRegion = foldTokens(region);
  if (foldedCity === "washington") return foldedRegion === "district of columbia";
  if (foldedCity === "new york" && foldedRegion === "ny") return true;
  return ambiguousCityRegions.has(foldedCity) && foldedCity === foldedRegion;
}

function splitTrailingCountry(part: string, addressCountry: string) {
  if (!isPlainPlaceToken(part)) return [part];
  const folded = foldTokens(part);
  for (const name of countryNames) {
    if (folded === name || !folded.endsWith(` ${name}`)) continue;
    const nameWordCount = name.split(" ").length;
    const words = part.trim().split(/\s+/);
    if (words.length <= nameWordCount) continue;
    const prefix = words.slice(0, -nameWordCount).join(" ");
    if (!isExplicitRegion(prefix, addressCountry)) return [part];
    return [prefix, words.slice(-nameWordCount).join(" ")];
  }
  return [part];
}

function isCountryLikePlace(part: string, addressCountry: string) {
  if (isUnitedStatesToken(part) || isAddressCountryName(part, addressCountry)) return true;
  const peeled = part.trim().replace(/[.!,;:]+$/g, "").trim();
  if (peeled !== part.trim() && (isUnitedStatesToken(peeled) || isAddressCountryName(peeled, addressCountry))) return true;
  const compact = part.replace(/[^A-Za-z]/g, "").toLowerCase();
  if (addressCountry !== "US" || (compact !== "us" && compact !== "usa" && !compact.startsWith("usa"))) return false;
  return /[.]/.test(part) && !isUnitedStatesToken(part) || (compact.startsWith("usa") && compact !== "usa");
}

function isRejectedCountrySuffix(part: string, addressCountry: string) {
  const words = part.trim().split(/\s+/);
  for (let count = 1; count < words.length; count += 1) {
    if (isAddressCountryName(words.slice(0, count).join(" "), addressCountry)) return true;
  }
  return false;
}

function isPlainPlaceToken(part: string) {
  return /^[\p{L}\p{M}\s.'’-]+$/u.test(part.trim());
}

function isAddressCountryName(part: string, addressCountry: string) {
  if (!isPlainPlaceToken(part)) return false;
  if (addressCountry === "US" && isUnitedStatesToken(part)) return true;
  if (!endsWithLetter(part)) return false;
  const folded = foldTokens(part);
  return countryNamesByCode[addressCountry]?.has(folded) === true || folded === addressCountry.toLowerCase();
}

function isUnitedStatesToken(part: string) {
  return /^(?:us|u\.s\.?|usa|u\.s\.a\.?)$/i.test(part.trim());
}

function isDistrictOfColumbia(part: string) {
  return /^d\.?c\.?$/i.test(part.replace(/\s+/g, ""));
}

function isExplicitRegion(part: string, addressCountry: string) {
  if (!isPlainPlaceToken(part) || !endsWithLetter(part)) return false;
  const trimmed = part.trim().replace(/\s+/g, " ");
  if (addressCountry === "US") {
    const code = trimmed.toLowerCase();
    return (/^[a-z]{2}$/.test(code) && getUsStateSuffix(code) === code) || isExplicitUsStateName(code);
  }
  const folded = foldTokens(trimmed);
  return Boolean(folded) && addressCountry === "CH" && swissCantons.has(folded);
}

function endsWithLetter(part: string) {
  return /\p{L}$/u.test(part.trim());
}

export function normalizeEmploymentType(value: string) {
  const normalized = value.toLowerCase().replace(/[_\s-]+/g, "");

  if (normalized === "fulltime" || normalized === "permanent") {
    return "FULL_TIME";
  }

  if (normalized === "parttime") {
    return "PART_TIME";
  }

  if (normalized === "contract" || normalized === "freelance") {
    return "CONTRACTOR";
  }

  if (normalized === "internship") {
    return "INTERN";
  }

  return "OTHER";
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatDescriptionAsHtml(value: string) {
  const paragraphs: string[] = [];
  for (const paragraph of value.split(/\n+/)) {
    const trimmed = paragraph.trim();
    if (trimmed) paragraphs.push(`<p>${escapeHtml(trimmed)}</p>`);
  }
  return paragraphs.join("");
}
