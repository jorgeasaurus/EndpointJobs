// These guards accept normalized, lowercase location tokens.
const trailingUsCountryOrZipPattern =
  / (?:\d{5}(?: \d{4})?|united states(?: of america)?|usa|us|u s a|u s)$/;
const trailingUsLocationNoisePattern =
  / (?:\d{5}(?: \d{4})?|united states(?: of america)?|usa|us|u s a|u s|remote|hybrid|on site|onsite|in person)$/;

function stripTrailingPattern(location: string, pattern: RegExp) {
  let current = location;
  while (true) {
    const next = current.replace(pattern, "");
    if (next === current) return current;
    current = next;
  }
}

function stripUsCountryAndZip(location: string) {
  return stripTrailingPattern(location, trailingUsCountryOrZipPattern);
}

export function stripUsLocationTail(location: string) {
  return stripTrailingPattern(location, trailingUsLocationNoisePattern);
}

const usStateNames = new Set(
  "alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|district of columbia".split("|")
);

export function isExplicitUsStateName(foldedLocation: string) {
  return usStateNames.has(foldedLocation);
}

export function isUsStateOnlyQualifier(normalizedLocation: string) {
  const qualifier = stripUsCountryAndZip(normalizedLocation);
  return getUsStateSuffix(qualifier) === qualifier || usStateNames.has(qualifier);
}

const usStateNameSuffixPattern = new RegExp(
  `(?:^| )(${[...usStateNames].sort((a, b) => b.length - a.length).join("|")})$`
);

export function getUsStateSuffix(normalizedLocation: string) {
  return /(?:^| )(al|ak|az|ar|ca|co|ct|de|dc|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy)$/.exec(
    stripUsCountryAndZip(normalizedLocation)
  )?.[1];
}

export function getUsStateNameSuffix(normalizedLocation: string) {
  return usStateNameSuffixPattern.exec(stripUsCountryAndZip(normalizedLocation))?.[1];
}

export function isAmbiguousPanamaCity(normalizedLocation: string) {
  return /\bpanama city\b/.test(normalizedLocation)
    && !/\b(?:panama city panama|ciudad de panama|republic of panama)\b/.test(normalizedLocation);
}

const usCountryPattern = /(?:^| )(?:united states(?: of america)?|usa|us|u s a|u s)(?: |$)/;

export function hasUsCountryToken(normalizedLocation: string) {
  return usCountryPattern.test(normalizedLocation);
}

export function hasUsLocationContext(normalizedLocation: string) {
  if (
    getUsStateSuffix(normalizedLocation)
    || hasUsCountryToken(normalizedLocation)
    || isLaCanadaUsCity(normalizedLocation)
  ) {
    return true;
  }

  const haystack = ` ${normalizedLocation} `;
  for (const name of usStateNames) {
    if (haystack.includes(` ${name} `)) return true;
  }
  return false;
}

export function isNewMexicoUsLocation(normalizedLocation: string) {
  if (` ${normalizedLocation} `.includes(" new mexico ")) {
    return true;
  }

  return /(?:^| )nm$/.test(stripUsCountryAndZip(normalizedLocation));
}

// The state must follow the city, so "La Cañada, Baja California" does not match
// and "La Cañada, CA (Hybrid)" does.
const laCanadaCaliforniaPattern =
  /(?:^| )la canada (?:flintridge|ca|california|los angeles)(?: |$)/;

/** La Cañada Flintridge, CA. A bare "La Canada" has no US evidence. */
export function isLaCanadaUsCity(normalizedLocation: string) {
  return laCanadaCaliforniaPattern.test(normalizedLocation)
    || (` ${normalizedLocation} `.includes(" la canada ") && hasUsCountryToken(normalizedLocation));
}

export function isJamaicaUsNeighborhood(normalizedLocation: string) {
  const haystack = ` ${normalizedLocation} `;
  if (!haystack.includes(" jamaica ")) {
    return false;
  }

  return (
    haystack.includes(" queens ")
    || haystack.includes(" jamaica ny ")
    || haystack.includes(" jamaica new york ")
  ) && !haystack.includes(" kingston ") && !haystack.includes(" jm ");
}
