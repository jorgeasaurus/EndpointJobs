import { cleanText } from "../shared";

const stateCodes = new Map(Object.entries({
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT",
  delaware: "DE", "district of columbia": "DC", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID",
  illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME",
  maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO",
  montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM",
  "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR",
  pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN",
  texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV",
  wisconsin: "WI", wyoming: "WY"
}));

/** Reads the location slug in "/job/US-TX-Fort-Worth/Title_R1" as "Fort Worth, TX". */
export function parseWorkdayLocationFromExternalPath(externalPath: string) {
  const [, slug = ""] = decodeURIComponent(externalPath).split("/").map(cleanText).filter(Boolean);
  const parts = withoutCountry(slug.split(/[_-]/).map(cleanText).filter(Boolean));

  const [first = "", ...rest] = parts;
  const leadingState = getStateCode(first);
  if (leadingState && rest.length > 0) return `${toTitleCase(rest)}, ${leadingState}`;

  // Longest first: "West Virginia" is a state, not a place called West in Virginia.
  for (const length of [3, 2, 1]) {
    const state = getStateCode(parts.slice(-length).join(" "));
    if (state) return parts.length > length ? `${toTitleCase(parts.slice(0, -length))}, ${state}` : toTitleCase(parts);
  }
  return toTitleCase(parts);
}

function withoutCountry(parts: string[]) {
  const [first = "", ...rest] = parts;
  return rest.length > 0 && /^usa?$/i.test(first) ? rest : parts;
}

function getStateCode(name: string) {
  return stateCodes.get(name.toLowerCase()) ?? (/^[a-z]{2}$/i.test(name) ? name.toUpperCase() : undefined);
}

function toTitleCase(parts: string[]) {
  return parts.join(" ").toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}
