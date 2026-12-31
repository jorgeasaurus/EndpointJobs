/** Each provider visits the markets by its own rank, lowest first. The order of the rows means nothing. */
type Market = {
  countries: readonly string[];
  theirStack: { rank: number };
  /** In every list of environment variables, the first one that is set wins. */
  daily: {
    /** The request cap can end a run early, so the lowest rank is also the safest. */
    rank: number;
    salaryEnv: string;
    requiresSalary: "true" | "false";
    titleEnvs: readonly string[];
    /** No terms means every title. */
    defaultTitles: string[];
    pageEnvs: readonly string[];
  };
  linkedIn: { rank: number; locationsEnv: string; defaultLocations: string };
};

const international: Market["daily"] = {
  rank: 2,
  salaryEnv: "JOB_RAPIDAPI_LATAM_HAS_SALARY",
  requiresSalary: "false",
  titleEnvs: ["JOB_RAPIDAPI_LATAM_QUERIES"],
  defaultTitles: ["intune", "jamf", "mdm", "uem", "endpoint"],
  pageEnvs: ["JOB_RAPIDAPI_LATAM_MAX_PAGES", "JOB_RAPIDAPI_MAX_PAGES"]
};

const otherCountries: Market = {
  countries: [],
  theirStack: { rank: 3 },
  daily: international,
  linkedIn: { rank: 2, locationsEnv: "JOB_RAPIDAPI_LINKEDIN_LATAM_LOCATION_FILTER", defaultLocations: "" }
};

const markets: readonly Market[] = [
  {
    countries: ["us", "ch", "it", "fr", "de"],
    theirStack: { rank: 0 },
    daily: {
      rank: 3,
      salaryEnv: "JOB_RAPIDAPI_HAS_SALARY",
      requiresSalary: "true",
      titleEnvs: [],
      defaultTitles: [],
      pageEnvs: ["JOB_RAPIDAPI_MAX_PAGES"]
    },
    linkedIn: {
      rank: 0,
      locationsEnv: "JOB_RAPIDAPI_LINKEDIN_LOCATION_FILTER",
      defaultLocations: '"United States" OR "Remote"'
    }
  },
  {
    countries: ["es"],
    theirStack: { rank: 1 },
    daily: {
      ...international,
      rank: 0,
      titleEnvs: ["JOB_RAPIDAPI_SPAIN_QUERIES", ...international.titleEnvs],
      pageEnvs: ["JOB_RAPIDAPI_SPAIN_MAX_PAGES", ...international.pageEnvs]
    },
    linkedIn: { rank: 1, locationsEnv: "JOB_RAPIDAPI_LINKEDIN_SPAIN_LOCATION_FILTER", defaultLocations: "" }
  },
  {
    countries: ["gb", "ca", "nl", "au", "pl"],
    theirStack: { rank: 2 },
    daily: { ...international, rank: 1 },
    linkedIn: { rank: 5, locationsEnv: "JOB_RAPIDAPI_LINKEDIN_GROWTH_LOCATION_FILTER", defaultLocations: "" }
  },
  otherCountries,
  {
    countries: ["sg"],
    theirStack: { rank: 4 },
    daily: international,
    linkedIn: { rank: 3, locationsEnv: "JOB_RAPIDAPI_LINKEDIN_SINGAPORE_LOCATION_FILTER", defaultLocations: "" }
  },
  {
    countries: ["in"],
    theirStack: { rank: 5 },
    daily: international,
    linkedIn: { rank: 4, locationsEnv: "JOB_RAPIDAPI_LINKEDIN_INDIA_LOCATION_FILTER", defaultLocations: "" }
  }
];

export function marketOf(countryCode: string) {
  const code = countryCode.trim().toLowerCase();
  return markets.find(({ countries }) => countries.includes(code)) ?? otherCountries;
}

/** Separate batches keep a busy market from crowding sparse ones out of a shared result limit. */
export function partitionJobCountryCodes(countryCodes: string[]) {
  return markets
    .toSorted((a, b) => a.theirStack.rank - b.theirStack.rank)
    .map((market) => countryCodes.filter((code) => marketOf(code) === market))
    .filter((batch) => batch.length > 0);
}

export function prioritizeRapidApiCountryCodes(countryCodes: string[]) {
  return countryCodes.toSorted((a, b) => marketOf(a).daily.rank - marketOf(b).daily.rank);
}

export function getRapidApiLinkedInLocationFilters() {
  return markets
    .map(({ linkedIn }) => linkedIn)
    .toSorted((a, b) => a.rank - b.rank)
    .map(({ locationsEnv, defaultLocations }) => process.env[locationsEnv]?.trim() || defaultLocations)
    .filter(Boolean);
}
