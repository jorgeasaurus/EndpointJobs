/** Locations checked against the employer's own page, keyed by listing URL without its query. */
const verifiedLocations = new Map([
  ["https://talents.vaia.com/companies/lowes/technology-operations-engineer-37989628", "Mooresville, NC"]
]);

export function correctVerifiedJobLocation(location: string, sourceUrl: string) {
  const { origin, pathname } = new URL(sourceUrl);
  return verifiedLocations.get(`${origin}${pathname}`.replace(/\/$/, "")) ?? location;
}
