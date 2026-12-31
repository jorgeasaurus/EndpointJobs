const highVolumeJobCountryCodes = new Set(["us", "ch", "it", "fr", "de"]);
const coreGrowthJobCountryCodes = new Set(["gb", "ca", "nl", "au", "pl"]);

export function isHighVolumeJobCountry(countryCode: string) {
  return highVolumeJobCountryCodes.has(countryCode.trim().toLowerCase());
}

export function isCoreGrowthJobCountry(countryCode: string) {
  return coreGrowthJobCountryCodes.has(countryCode.trim().toLowerCase());
}

export function isSpainJobCountry(countryCode: string) {
  return countryCode.trim().toLowerCase() === "es";
}

export function isSingaporeJobCountry(countryCode: string) {
  return countryCode.trim().toLowerCase() === "sg";
}

export function isIndiaJobCountry(countryCode: string) {
  return countryCode.trim().toLowerCase() === "in";
}

export function partitionJobCountryCodes(countryCodes: string[]) {
  const primary: string[] = [];
  const spain: string[] = [];
  const coreGrowth: string[] = [];
  const secondary: string[] = [];
  const singapore: string[] = [];
  const india: string[] = [];

  for (const countryCode of countryCodes) {
    if (isSpainJobCountry(countryCode)) {
      spain.push(countryCode);
    } else if (isHighVolumeJobCountry(countryCode)) {
      primary.push(countryCode);
    } else if (isCoreGrowthJobCountry(countryCode)) {
      coreGrowth.push(countryCode);
    } else if (isSingaporeJobCountry(countryCode)) {
      singapore.push(countryCode);
    } else if (isIndiaJobCountry(countryCode)) {
      india.push(countryCode);
    } else {
      secondary.push(countryCode);
    }
  }

  return [primary, spain, coreGrowth, secondary, singapore, india].filter((batch) => batch.length > 0);
}
