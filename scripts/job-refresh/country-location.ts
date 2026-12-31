import { inferLocationCurrency } from "../../src/lib/job-trust";
import { hasUsLocationContext, isExplicitUsStateName } from "../../src/lib/location-context";
import { inferAddressCountry } from "../../src/lib/rich-result-schema";
import { foldTokens } from "../../src/lib/text";
import { resolveJobMapLocation } from "./map-location";
import { cleanText } from "./shared";

/** A country whose ISO code also reads as a US state, or whose places are often left unqualified. */
type Country = {
  code: "CA" | "IN" | "SG";
  currency: string;
  label: string;
  pattern: RegExp;
  trailingCode: RegExp;
  /** Regions that prove the country only beside another part: "Ontario, CA" is in California. */
  regions: ReadonlySet<string>;
  /** Places that prove the country on their own. */
  places: ReadonlySet<string>;
};

const countries: readonly Country[] = [
  {
    code: "CA",
    currency: "CAD",
    label: "Canada",
    pattern: /\bcanada\b/i,
    trailingCode: /(?:,\s*[Cc][Aa]|\s+CA)$/,
    regions: new Set([
      "ab", "bc", "mb", "nb", "nl", "ns", "nt", "nu", "on", "ontario", "pe", "qc", "sk", "yt"
    ]),
    places: new Set([
      "alberta", "british columbia", "manitoba", "new brunswick",
      "newfoundland", "newfoundland and labrador", "northwest territories",
      "nova scotia", "nunavut", "prince edward island", "quebec",
      "saskatchewan", "yukon",
      "brampton", "burnaby", "calgary", "edmonton", "gatineau", "halifax",
      "hamilton", "kanata", "kelowna", "kitchener", "laval", "markham",
      "mississauga", "montreal", "oakville", "ottawa", "quebec city", "regina",
      "richmond hill", "saskatoon", "st john s", "surrey", "toronto",
      "vancouver", "vaughan", "victoria", "waterloo", "winnipeg"
    ])
  },
  {
    code: "IN",
    currency: "INR",
    label: "India",
    pattern: /\bindia\b/i,
    trailingCode: /(?:,\s*[Ii][Nn]|\s+IN)$/,
    // ISO 3166-2:IN codes, plus the older OR (Odisha) and UK (Uttarakhand).
    regions: new Set([
      "an", "ap", "ar", "as", "br", "cg", "ch", "dd", "dh", "dl", "dn",
      "ga", "gj", "hp", "hr", "jh", "jk", "ka", "kl", "la", "ld", "mh",
      "ml", "mn", "mp", "mz", "nl", "od", "or", "pb", "py", "rj", "sk",
      "tg", "tn", "tr", "ts", "uk", "up", "ut", "wb"
    ]),
    places: new Set([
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
    ])
  },
  {
    code: "SG",
    currency: "SGD",
    label: "Singapore",
    pattern: /\bsingapore\b/i,
    trailingCode: /(?:,\s*[Ss][Gg]|\s+SG)$/,
    regions: new Set(),
    places: new Set()
  }
];

const countriesByName = new Map(countries.flatMap((country) => [
  [country.code.toLowerCase(), country],
  [country.label.toLowerCase(), country]
]));

const otherCountryLabels = new Map([
  ["at", "Austria"],
  ["au", "Australia"],
  ["be", "Belgium"],
  ["dk", "Denmark"],
  ["fi", "Finland"],
  ["gb", "United Kingdom"],
  ["ie", "Ireland"],
  ["nl", "Netherlands"],
  ["no", "Norway"],
  ["nz", "New Zealand"],
  ["pl", "Poland"],
  ["pt", "Portugal"],
  ["se", "Sweden"],
  ["za", "South Africa"]
]);

export function resolveCountryQualifier(countryCode: string | undefined, countryName?: string) {
  return countriesByName.get(cleanText(countryCode).toLowerCase())
    ?? countriesByName.get(cleanText(countryName).toLowerCase());
}

export function formatQualifiedCountry(countryCode: string | undefined, countryName?: string) {
  const code = cleanText(countryCode);
  return cleanText(countryName)
    || resolveCountryQualifier(code)?.label
    || (otherCountryLabels.get(code.toLowerCase()) ?? code);
}

export function joinUniqueLocationParts(parts: Array<string | undefined>) {
  const cleaned = parts.map(cleanText).filter(Boolean);
  const keys = cleaned.map((part) => part.toLowerCase());
  return cleaned.filter((_, index) => keys.indexOf(keys[index] ?? "") === index).join(", ");
}

function isUsRegion(part: string) {
  return /\b(?:county|parish)\b/i.test(part) || isExplicitUsStateName(foldTokens(part));
}

/** Whether the code after `place` means the country and not the US state: "Pune, IN", not "Carmel, IN". */
function ownsTrailingCode({ code, pattern, places, regions }: Country, place: string) {
  if (code === "SG") return true;
  const parts = place.split(",").map(cleanText).filter(Boolean);
  if (parts.length < 2) {
    return places.has(foldTokens(place)) || pattern.test(resolveJobMapLocation(place)?.label ?? "");
  }
  if (parts.some(isUsRegion)) return false;
  return code === "IN" || parts.map(foldTokens).some((part) => regions.has(part) || places.has(part));
}

function stripRegionCode(place: string, regions: ReadonlySet<string>) {
  const [, prefix = "", code = ""] = /^(.*),\s*([a-z]{2})$/i.exec(place) ?? [];
  return regions.has(code.toLowerCase()) && cleanText(prefix) || place;
}

function isElsewhere(segment: string, place: string, hasCode: boolean, country: Country) {
  if (country.pattern.test(place)) return false;
  const mapLocation = resolveJobMapLocation(segment);
  if (mapLocation && !country.pattern.test(mapLocation.label)) return true;
  if (hasCode && !ownsTrailingCode(country, place)) return true;

  const evidence = stripRegionCode(place, country.regions);
  return (inferAddressCountry({ location: evidence, mapLocation }) ?? country.code) !== country.code
    || (inferLocationCurrency(evidence) ?? country.currency) !== country.currency
    || hasUsLocationContext(foldTokens(evidence));
}

type SegmentReading = {
  segment: string;
  /** `assumed` segments carry no evidence of their own, so the job-level country is a guess. */
  kind: "elsewhere" | "stated" | "assumed";
  qualified: string;
};

function readSegment(segment: string, country: Country): SegmentReading {
  const isBareCode = segment.toLowerCase() === country.code.toLowerCase();
  if (isBareCode) return { segment, kind: "stated", qualified: country.label };

  const hasCode = country.trailingCode.test(segment);
  const place = hasCode ? cleanText(segment.replace(country.trailingCode, "")) : segment;
  if (isElsewhere(segment, place, hasCode, country)) return { segment, kind: "elsewhere", qualified: segment };
  if (country.pattern.test(place)) return { segment, kind: "stated", qualified: place };
  return {
    segment,
    kind: hasCode ? "stated" : "assumed",
    qualified: [place, country.label].filter(Boolean).join(", ")
  };
}

export function qualifyLocationSegments(
  segments: readonly string[],
  countryCode: string | undefined,
  countryName?: string
) {
  const cleaned = segments.map(cleanText).filter(Boolean);
  const country = resolveCountryQualifier(countryCode, countryName);
  if (!country) return cleaned;

  const readings = cleaned.map((segment) => readSegment(segment, country));
  const isMixedCountryList = readings.some(({ kind }) => kind === "elsewhere");
  return readings.map(({ segment, kind, qualified }) =>
    kind === "assumed" && isMixedCountryList ? segment : qualified);
}

export function qualifyLocationForCountry(
  location: string,
  countryCode: string | undefined,
  countryName?: string
) {
  return qualifyLocationSegments(location.split(";"), countryCode, countryName).join("; ");
}
