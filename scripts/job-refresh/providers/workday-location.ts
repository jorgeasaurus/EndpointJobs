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

// "West Virginia" on its own is a state, not a place called West in Virginia.
const placeThenState = new RegExp(`^(?!west virginia$)(.+?) (${[...stateCodes.keys()].join("|")}|[a-z]{2})$`, "i");

/** Reads the location slug in "/job/US-TX-Fort-Worth/Title_R1" as "Fort Worth, TX". */
export function parseWorkdayLocationFromExternalPath(externalPath: string) {
  const slug = decodeURIComponent(externalPath).split("/")[2] ?? "";
  const words = cleanText(slug.replace(/[_-]+/g, " ")).replace(/^usa? /i, "");

  const [first = "", ...rest] = words.split(" ");
  const leadingState = getStateCode(first);
  if (leadingState && rest.length > 0) return `${toTitleCase(rest.join(" "))}, ${leadingState}`;

  const [, place, state] = placeThenState.exec(words) ?? [];
  return place && state ? `${toTitleCase(place)}, ${getStateCode(state)}` : toTitleCase(words);
}

function getStateCode(name: string) {
  return stateCodes.get(name.toLowerCase()) ?? (/^[a-z]{2}$/i.test(name) ? name.toUpperCase() : undefined);
}

function toTitleCase(value: string) {
  return value.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}
