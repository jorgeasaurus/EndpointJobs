import { unitedStatesNames } from "@/lib/countries";
import { hasUsLocationContext } from "@/lib/location-context";
import { foldTokens } from "@/lib/text";

// Only these spellings are shortened to a country. Others, such as "Peru" in "Peru, IL", stay as listed.
const countrySpellings: Record<string, readonly string[]> = {
  "United States": unitedStatesNames,
  "United Kingdom": ["united kingdom", "great britain", "uk", "england", "scotland", "wales"],
  Canada: ["canada"],
  Germany: ["germany", "deutschland"],
  France: ["france"],
  Spain: ["spain", "espana"],
  Italy: ["italy", "italia"],
  Netherlands: ["netherlands", "nederland"],
  Ireland: ["ireland"],
  Australia: ["australia"],
  India: ["india"],
  Mexico: ["mexico"],
  Switzerland: ["switzerland", "schweiz"],
  Japan: ["japan"],
  Singapore: ["singapore"],
  "New Zealand": ["new zealand"],
  Brazil: ["brazil", "brasil"],
  Poland: ["poland"],
  Sweden: ["sweden"],
  Austria: ["austria"],
  Belgium: ["belgium"],
  Portugal: ["portugal"]
};
const countriesBySpelling = new Map(
  Object.entries(countrySpellings).flatMap(([country, spellings]) =>
    spellings.map((spelling) => [spelling, country] as const))
);

export function formatRolePlace(location: string) {
  const [city, ...rest] = location.split(",").map((part) => part.trim()).filter(Boolean);
  const folded = foldTokens(location);
  if (city === undefined || !folded || folded === "remote") return undefined;

  const country = countryOf([city, ...rest], folded);
  const foldedCity = foldTokens(city);
  if (foldedCity === "remote") return country;
  if (country === undefined) return rest.length > 0 ? `${city}, ${rest[0]}` : city;
  return foldedCity === foldTokens(country) ? country : `${city}, ${country}`;
}

function countryOf(parts: readonly string[], foldedLocation: string) {
  const named = parts.map((part) => countriesBySpelling.get(foldTokens(part))).findLast(Boolean);
  if (named) return named;
  const isUs = hasUsLocationContext(foldedLocation) || /\b(?:county|parish)\b/i.test(parts.join(","));
  return isUs ? "United States" : undefined;
}
