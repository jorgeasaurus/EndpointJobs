/** Every filter and its URL parameter, in URL order. No app imports, so the proxy bundle can stay small. */
export const filterParams = [
  ["query", "q"],
  ["locationQuery", "location"],
  ["selectedPlatforms", "platforms"],
  ["selectedTools", "tools"],
  ["selectedMetroAreas", "metroAreas"],
  ["workplace", "workplace"],
  ["sponsorship", "sponsorship"],
  ["salaryOnly", "salary"],
  ["leadershipOnly", "leadership"],
  ["minimumSalary", "minSalary"],
  ["seniority", "seniority"],
  ["roleFamily", "family"],
  ["freshness", "freshness"],
  ["sort", "sort"]
] as const;

/** `locations` and `remote` come from links older than the current filters. */
export const filterSearchParamKeys = [...filterParams.map(([, param]) => param), "locations", "remote"];

export const boardHomeRedirectKeys = new Set([...filterSearchParamKeys, "page"]);
