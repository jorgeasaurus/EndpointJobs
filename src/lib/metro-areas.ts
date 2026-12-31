import { foldTokens, normalizeTokens } from "@/lib/text";
import { getJobWorkplace } from "@/lib/workplace";
import type { Job } from "@/types/job";

type MetroArea = {
  label: string;
  /** Folded words that place a job here, in the filter and on the map. */
  keywords: readonly string[];
  /** Words too loose for a map pin. */
  filterOnly?: readonly string[];
  excludes?: readonly string[];
};

const metroAreas = [
  { label: "Asunción, Paraguay", keywords: ["asuncion"] },
  { label: "Atlanta, GA", keywords: ["atlanta", "georgia us"] },
  { label: "Austin, TX", keywords: ["austin", "bastrop tx", "bastrop bastrop", "tarrytown travis"] },
  { label: "Baltimore, MD", keywords: ["baltimore", "cockeysville"] },
  { label: "Barcelona, Spain", keywords: ["barcelona"] },
  { label: "Berlin, Germany", keywords: ["berlin"] },
  { label: "Bilbao, Spain", keywords: ["bilbao"] },
  { label: "Bogotá, Colombia", keywords: ["bogota"] },
  { label: "Boston, MA", keywords: ["boston", "watertown ma"] },
  { label: "Buenos Aires, Argentina", keywords: ["buenos aires argentina", "caba", "capital federal"] },
  { label: "Charlotte, NC", keywords: ["charlotte", "davidson mecklenburg"] },
  {
    label: "Chicago, IL",
    keywords: ["chicago", "oak brook", "schiller park", "bartlett dupage", "morton grove", "illinois us"]
  },
  {
    label: "Columbus, OH",
    keywords: ["columbus", "grandview heights", "marysville union county", "ohio united states"]
  },
  { label: "Dallas, TX", keywords: ["dallas", "plano"] },
  { label: "Denver, CO", keywords: ["denver", "westminster", "fort collins", "jacks cabin gunnison"] },
  { label: "Detroit, MI", keywords: ["detroit"] },
  { label: "Frankfurt, Germany", keywords: ["frankfurt"] },
  { label: "Guadalajara, Mexico", keywords: ["guadalajara"] },
  { label: "Guatemala City, Guatemala", keywords: ["guatemala city", "ciudad de guatemala"] },
  { label: "Guayaquil, Ecuador", keywords: ["guayaquil"] },
  { label: "Houston, TX", keywords: ["houston", "texas city", "galveston county"] },
  { label: "Indianapolis, IN", keywords: ["indianapolis", "zionsville boone"] },
  {
    label: "Jersey City, NJ",
    keywords: [
      "jersey city", "five corners", "paramus", "princeton", "berkeley heights", "union county", "new jersey us",
      "morristown morris"
    ]
  },
  { label: "Kansas City, MO", keywords: ["kansas city", "overland park", "saint martins", "missouri us"] },
  { label: "Kingston, Jamaica", keywords: ["kingston jamaica", "kingston jm"] },
  { label: "La Paz, Bolivia", keywords: ["la paz bolivia", "la paz bo"], filterOnly: ["nuestra senora de la paz"] },
  { label: "Lima, Peru", keywords: ["lima peru", "lima pe"] },
  { label: "London, UK", keywords: ["london", "england united kingdom"] },
  {
    label: "Los Angeles, CA",
    keywords: [
      "los angeles", "culver city", "beverly hills", "huntington orange county", "hawthorne ca", "pico heights",
      "textile finance", "el segundo"
    ]
  },
  { label: "Madrid, Spain", keywords: ["madrid"] },
  { label: "Málaga, Spain", keywords: ["malaga"] },
  { label: "Managua, Nicaragua", keywords: ["managua"] },
  {
    label: "Maryland",
    keywords: ["annapolis junction", "odenton", "usa md", "anne arundel", "savage", "bethesda", "rockville md"]
  },
  { label: "Medellín, Colombia", keywords: ["medellin"] },
  { label: "Mexico City, Mexico", keywords: ["mexico city", "cdmx", "ciudad de mexico", "mexico df"] },
  { label: "Miami, FL", keywords: ["miami"] },
  { label: "Milan, Italy", keywords: ["milan", "milano"] },
  { label: "Milwaukee, WI", keywords: ["milwaukee", "butler waukesha"] },
  { label: "Monterrey, Mexico", keywords: ["monterrey"] },
  { label: "Montevideo, Uruguay", keywords: ["montevideo"] },
  { label: "Munich, Germany", keywords: ["munich", "munchen", "muenchen"] },
  { label: "Nashville, TN", keywords: ["nashville"] },
  {
    label: "New York, NY",
    keywords: ["nyc", "grand central", "manhattan", "brooklyn", "flatbush"],
    filterOnly: ["new york"]
  },
  {
    label: "Northern Virginia",
    keywords: [
      "fairfax county", "springfield", "vienna", "sterling", "fort belvoir", "stafford county", "brooke stafford",
      "alexandria city", "chantilly fairfax", "clifton fairfax"
    ],
    filterOnly: ["northern virginia", "arlington"]
  },
  { label: "Palma, Spain", keywords: ["palma de mallorca", "palma mallorca", "palma spain", "palma es"] },
  { label: "Panama City, Panama", keywords: ["panama city panama", "ciudad de panama"] },
  { label: "Paris, France", keywords: ["paris", "ile de france", "hauts de seine"] },
  {
    label: "Philadelphia, PA",
    keywords: ["philadelphia", "elkins park", "william penn annex", "southeastern chester"]
  },
  { label: "Phoenix, AZ", keywords: ["phoenix", "tempe maricopa"] },
  { label: "Portland, OR", keywords: ["portland"] },
  { label: "Quito, Ecuador", keywords: ["quito"] },
  { label: "Raleigh-Durham, NC", keywords: ["durham", "morrisville wake"], filterOnly: ["raleigh"] },
  { label: "Rio de Janeiro, Brazil", keywords: ["rio de janeiro"] },
  { label: "San Diego, CA", keywords: ["san diego"] },
  { label: "San Francisco, CA", keywords: ["san francisco"] },
  {
    label: "San Jose, CA",
    keywords: ["san jose", "campbell", "santa clara county", "sunnyvale"],
    excludes: ["costa rica", "san jose cr"]
  },
  { label: "San José, Costa Rica", keywords: ["san jose costa rica", "san jose cr"] },
  { label: "San Juan, Puerto Rico", keywords: ["san juan puerto rico", "san juan pr"] },
  { label: "San Salvador, El Salvador", keywords: ["san salvador"] },
  { label: "Santa Cruz, Bolivia", keywords: ["santa cruz bolivia", "santa cruz de la sierra", "santa cruz bo"] },
  { label: "Santo Domingo, Dominican Republic", keywords: ["santo domingo"], excludes: ["santo domingo pueblo"] },
  { label: "Santiago, Chile", keywords: ["santiago chile", "santiago de chile"] },
  { label: "São Paulo, Brazil", keywords: ["sao paulo"] },
  { label: "Seattle, WA", keywords: ["seattle", "bellevue", "king county"], filterOnly: ["redmond"] },
  { label: "Seville, Spain", keywords: ["sevilla", "seville"] },
  { label: "Tegucigalpa, Honduras", keywords: ["tegucigalpa"] },
  {
    label: "Valencia, Spain",
    keywords: [],
    filterOnly: ["valencia", "comunitat valenciana", "comunidad valenciana"],
    excludes: ["valencia ca", "valencia california"]
  },
  {
    label: "Washington, DC",
    keywords: ["washington d c", "washington dc", "usa dc washington", "mount rainier", "triangle prince william"]
  },
  { label: "Zaragoza, Spain", keywords: ["zaragoza"] },
  { label: "Zurich, Switzerland", keywords: ["zurich", "fehraltorf", "uitikon", "dietikon", "horgen"] }
] as const satisfies readonly MetroArea[];

export type MetroAreaFilter = (typeof metroAreas)[number]["label"];

export const metroAreaOptions: readonly MetroAreaFilter[] = metroAreas.map(({ label }) => label);

const metroAreasByLabel: ReadonlyMap<string, MetroArea> = new Map(metroAreas.map((area) => [area.label, area]));

export function metroPinKeywords(label: string) {
  return metroAreasByLabel.get(label)?.keywords ?? [];
}

export function matchingMetroAreas(job: Job) {
  const isNear = metroMatcher(job);
  return metroAreaOptions.filter(isNear);
}

export const metroAreaMatcher = {
  matches(job: Job, value: MetroAreaFilter) {
    return metroMatcher(job)(value);
  }
};

function metroMatcher(job: Job) {
  const location = `${job.location} ${job.mapLocation?.label ?? ""} ${getJobWorkplace(job)}`;
  const words = ` ${foldTokens(location)} `;
  const includesAny = (keywords: readonly string[] = []) => keywords.some((keyword) => words.includes(` ${keyword} `));
  // With its accent and without California, San José is the city in Costa Rica.
  const isCostaRicanSanJose = ` ${normalizeTokens(location)} `.includes(" san josé ")
    && !includesAny(["ca", "california"]);

  return (label: MetroAreaFilter) => {
    if (label === "San Jose, CA" && isCostaRicanSanJose) return false;
    const area = metroAreasByLabel.get(label);
    return area !== undefined
      && !includesAny(area.excludes)
      && (includesAny(area.keywords) || includesAny(area.filterOnly));
  };
}
