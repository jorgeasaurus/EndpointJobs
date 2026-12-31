export const unitedStatesNames = ["united states", "usa", "us", "united states of america"] as const;

// These functions accept foldTokens() output: lowercase words with single spaces.
const usStates: Record<string, string> = {
  al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california", co: "colorado",
  ct: "connecticut", de: "delaware", dc: "district of columbia", fl: "florida", ga: "georgia", hi: "hawaii",
  id: "idaho", il: "illinois", in: "indiana", ia: "iowa", ks: "kansas", ky: "kentucky", la: "louisiana",
  me: "maine", md: "maryland", ma: "massachusetts", mi: "michigan", mn: "minnesota", ms: "mississippi",
  mo: "missouri", mt: "montana", ne: "nebraska", nv: "nevada", nh: "new hampshire", nj: "new jersey",
  nm: "new mexico", ny: "new york", nc: "north carolina", nd: "north dakota", oh: "ohio", ok: "oklahoma",
  or: "oregon", pa: "pennsylvania", ri: "rhode island", sc: "south carolina", sd: "south dakota",
  tn: "tennessee", tx: "texas", ut: "utah", vt: "vermont", va: "virginia", wa: "washington",
  wv: "west virginia", wi: "wisconsin", wy: "wyoming"
};
export const usStateCodes = Object.keys(usStates);
const usStateNames = new Set(Object.values(usStates));

const usCountry = [...unitedStatesNames, "u s a", "u s"].join("|");
const zip = "\\d{5}(?: \\d{4})?";
const workplace = "remote|hybrid|on site|onsite|in person";
const usCountryPattern = new RegExp(`(?:^| )(?:${usCountry})(?: |$)`);
const usCountryTail = new RegExp(`(?: (?:${zip}|${usCountry}))+$`);
const usLocationTail = new RegExp(`(?: (?:${zip}|${usCountry}|${workplace}))+$`);
const usStateNamePattern = new RegExp(`(?:^| )(?:${[...usStateNames].join("|")})(?: |$)`);
const usStateCodeSuffix = new RegExp(`(?:^| )(${usStateCodes.join("|")})$`);
const usStateNameSuffix = new RegExp(`(?:^| )(${[...usStateNames].join("|")})$`);

export function isExplicitUsStateName(foldedLocation: string) {
  return usStateNames.has(foldedLocation);
}

/** The state code that ends a location, before any ZIP code or US country name. */
export function getUsStateSuffix(foldedLocation: string) {
  return usStateCodeSuffix.exec(foldedLocation.replace(usCountryTail, ""))?.[1];
}

/** `getUsStateSuffix`, or the full state name, also before a workplace such as "remote". */
export function trailingUsState(foldedLocation: string) {
  const place = foldedLocation.replace(usLocationTail, "");
  return getUsStateSuffix(place) ?? usStateNameSuffix.exec(place)?.[1];
}

export function isUsStateOnly(foldedLocation: string) {
  const place = foldedLocation.replace(usCountryTail, "");
  return usStateNames.has(place) || usStateCodes.includes(place);
}

export function hasUsCountryToken(foldedLocation: string) {
  return usCountryPattern.test(foldedLocation);
}

export function hasUsLocationContext(foldedLocation: string) {
  return getUsStateSuffix(foldedLocation) !== undefined
    || hasUsCountryToken(foldedLocation)
    || isLaCanadaUsCity(foldedLocation)
    || usStateNamePattern.test(foldedLocation);
}

export function isAmbiguousPanamaCity(foldedLocation: string) {
  return /\bpanama city\b/.test(foldedLocation)
    && !/\b(?:panama city panama|ciudad de panama|republic of panama)\b/.test(foldedLocation);
}

export function isNewMexicoUsLocation(foldedLocation: string) {
  return /(?:^| )new mexico(?: |$)/.test(foldedLocation) || getUsStateSuffix(foldedLocation) === "nm";
}

/**
 * La Cañada Flintridge, CA. A bare "La Canada" has no US evidence. The state must
 * follow the city, so "La Cañada, Baja California" does not match.
 */
export function isLaCanadaUsCity(foldedLocation: string) {
  return /(?:^| )la canada (?:flintridge|ca|california|los angeles)(?: |$)/.test(foldedLocation)
    || (/(?:^| )la canada(?: |$)/.test(foldedLocation) && hasUsCountryToken(foldedLocation));
}

/** New Mexico, La Cañada Flintridge, or Jamaica in Queens, not the countries. */
export function isUsPlaceWithForeignName(foldedLocation: string) {
  return isNewMexicoUsLocation(foldedLocation)
    || isLaCanadaUsCity(foldedLocation)
    || isJamaicaUsNeighborhood(foldedLocation);
}

export function isJamaicaUsNeighborhood(foldedLocation: string) {
  return /(?:^| )jamaica(?: |$)/.test(foldedLocation)
    && /(?:^| )(?:queens|jamaica ny|jamaica new york)(?: |$)/.test(foldedLocation)
    && !/(?:^| )(?:kingston|jm)(?: |$)/.test(foldedLocation);
}
