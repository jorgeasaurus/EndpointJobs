import { unitedStatesNames } from "@/lib/location-context";
import { foldDiacritics } from "@/lib/text";

type Country = {
  code: string;
  /** Folded names that identify the country in any listing text. */
  names: readonly string[];
  /** Folded names that only count as the country part of an address. */
  addressNames?: readonly string[];
  /** Folded names that count inside a listing text, but do not spell out the country. */
  textNames?: readonly string[];
  /**
   * Where a US state after the name wins, as in "Peru, IL" or "Poland, OH":
   * `everywhere`, on map pins, on the pins of its cities, or never.
   */
  usStateWins: "everywhere" | "pins" | "city-pins" | "never";
};

// The first row found in a text wins, so the order matters.
const countryRows = [
  { code: "US", names: unitedStatesNames, usStateWins: "never" },
  {
    code: "GB",
    names: ["united kingdom", "great britain", "northern ireland", "england", "scotland", "wales", "uk"],
    usStateWins: "everywhere"
  },
  { code: "AU", names: ["australia"], usStateWins: "city-pins" },
  { code: "NZ", names: ["new zealand"], usStateWins: "everywhere" },
  { code: "CA", names: ["canada"], usStateWins: "pins" },
  { code: "DE", names: ["germany", "deutschland"], usStateWins: "city-pins" },
  { code: "CH", names: ["switzerland"], addressNames: ["schweiz", "suisse", "svizzera"], usStateWins: "never" },
  { code: "FR", names: ["france"], usStateWins: "never" },
  { code: "ES", names: ["spain", "espana"], usStateWins: "everywhere" },
  { code: "NL", names: ["netherlands", "nederland"], usStateWins: "everywhere" },
  { code: "PL", names: ["poland", "polska"], usStateWins: "everywhere" },
  { code: "DK", names: ["denmark", "danmark"], usStateWins: "everywhere" },
  { code: "SE", names: ["sweden", "sverige"], usStateWins: "everywhere" },
  { code: "FI", names: ["finland", "suomi"], usStateWins: "everywhere" },
  { code: "NO", names: ["norway", "norge"], usStateWins: "everywhere" },
  { code: "BE", names: ["belgium", "belgie", "belgique"], usStateWins: "everywhere" },
  { code: "IE", names: ["ireland", "eire"], usStateWins: "everywhere" },
  { code: "AT", names: ["austria", "osterreich"], usStateWins: "everywhere" },
  { code: "PT", names: ["portugal"], usStateWins: "everywhere" },
  { code: "ZA", names: ["south africa"], usStateWins: "everywhere" },
  { code: "IN", names: ["india"], usStateWins: "pins" },
  { code: "SG", names: ["singapore"], usStateWins: "pins" },
  { code: "IT", names: ["italy"], usStateWins: "never" },
  { code: "PH", names: ["philippines"], usStateWins: "never" },
  { code: "KR", names: ["south korea"], usStateWins: "never" },
  { code: "BR", names: ["brazil", "brasil"], usStateWins: "everywhere" },
  { code: "AR", names: ["argentina"], usStateWins: "never" },
  { code: "CL", names: ["chile"], usStateWins: "everywhere" },
  { code: "CO", names: ["colombia"], usStateWins: "everywhere" },
  { code: "PE", names: ["peru"], usStateWins: "everywhere" },
  { code: "US", names: [], textNames: ["new mexico"], usStateWins: "never" },
  { code: "MX", names: ["mexico"], usStateWins: "everywhere" },
  { code: "GT", names: ["guatemala"], usStateWins: "everywhere" },
  { code: "BZ", names: ["belize"], usStateWins: "everywhere" },
  { code: "SV", names: ["el salvador"], usStateWins: "everywhere" },
  { code: "HN", names: ["honduras"], usStateWins: "everywhere" },
  { code: "NI", names: ["nicaragua"], usStateWins: "everywhere" },
  { code: "CR", names: ["costa rica"], usStateWins: "everywhere" },
  { code: "PA", names: ["panama"], usStateWins: "everywhere" },
  { code: "EC", names: ["ecuador"], usStateWins: "everywhere" },
  { code: "UY", names: ["uruguay"], usStateWins: "everywhere" },
  { code: "PY", names: ["paraguay"], usStateWins: "everywhere" },
  { code: "BO", names: ["bolivia"], usStateWins: "everywhere" },
  { code: "DO", names: ["dominican republic", "republica dominicana"], usStateWins: "everywhere" },
  { code: "JM", names: ["jamaica"], usStateWins: "everywhere" },
  { code: "PR", names: ["puerto rico", "pr"], usStateWins: "everywhere" }
] as const satisfies readonly Country[];

export type CountryCode = (typeof countryRows)[number]["code"];

const countries: readonly (Country & { code: CountryCode })[] = countryRows;

/** The word that makes a name another place, as in "New England" and "Northern Ireland". */
const lookalikePrefixes: ReadonlyMap<string, string> = new Map<(typeof countryRows)[number]["names"][number], string>([
  ["england", "new"],
  ["mexico", "new"],
  ["wales", "new south"],
  ["ireland", "northern"]
]);

/** A pattern source for a folded name that skips those other places. */
export function withoutLookalikes(name: string) {
  const prefix = lookalikePrefixes.get(name);
  return prefix ? `(?<!${prefix} )${name}` : name;
}

const patterns = countries.map((country) => {
  const names = [...country.names, ...(country.textNames ?? [])].map(withoutLookalikes);
  return { country, pattern: new RegExp(`\\b(?:${names.join("|")})\\b`, "i") };
});

/** The folded names of a country, without abbreviations such as "uk". */
export function spelledOutNames(code: CountryCode) {
  return countries
    .filter((country) => country.code === code)
    .flatMap(({ names, addressNames = [] }) => [...names, ...addressNames])
    .filter((name) => name.length > 2);
}

/** The countries named in a text, best match first. */
export function countriesNamedIn(value: string) {
  const text = foldDiacritics(value);
  return patterns.filter(({ pattern }) => pattern.test(text)).map(({ country }) => country);
}

const countryByName = new Map(
  countries.flatMap((country) =>
    [...country.names, ...(country.addressNames ?? [])].map((name) => [name, country] as const))
);

/** The country that a folded name spells out in full. */
export function countryNamed(foldedName: string) {
  return countryByName.get(foldedName);
}

const namesLongestFirst = [...countryByName.keys()].sort((left, right) => right.length - left.length);

/** The country name that ends a folded text after at least one other word. */
export function trailingCountryName(foldedText: string) {
  return namesLongestFirst.find((name) => foldedText.endsWith(` ${name}`));
}
