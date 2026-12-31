import { countryNamed, type CountryCode } from "@/lib/countries";
import {
  getUsStateSuffix,
  hasUsCountryToken,
  isAmbiguousPanamaCity,
  isJamaicaUsNeighborhood,
  isLaCanadaUsCity,
  isNewMexicoUsLocation,
  isUsStateOnly,
  trailingUsState
} from "@/lib/location-context";
import { metroPinKeywords } from "@/lib/metro-areas";
import { foldDiacritics } from "@/lib/text";
import type { JobMapLocation } from "@/types/job";

type Coordinate = readonly [label: string, latitude: number, longitude: number, ...keys: readonly string[]];

// The first match wins, so "Irving, TX" comes before "Dallas, TX". The keys of a
// metro area filter come from metro-areas.ts; only its extra pin keys are here. A key
// that contains a shorter one, such as "remote australia", still matches a part of
// "Remote; Australia, Canada".
const locationCoordinates = [
  ["Washington, DC", 38.9072, -77.0369],
  ["New York, NY", 40.7128, -74.006, "new york city", "new york new york"],
  ["San Francisco, CA", 37.7749, -122.4194],
  ["San Jose, CA", 37.3382, -121.8863],
  ["Mountain View, CA", 37.3861, -122.0839, "mountain view"],
  ["Los Angeles, CA", 34.0522, -118.2437, "hawthorne los angeles", "claremont los angeles"],
  ["Costa Mesa, CA", 33.6411, -117.9187, "costa mesa", "stanton orange county"],
  ["San Diego, CA", 32.7157, -117.1611],
  ["Seattle, WA", 47.6062, -122.3321, "greater seattle area"],
  ["Portland, OR", 45.5152, -122.6784],
  ["Phoenix, AZ", 33.4484, -112.074],
  ["Salt Lake City, UT", 40.7608, -111.891, "salt lake city", "sandy salt lake"],
  ["Denver, CO", 39.7392, -104.9903],
  ["Irving, TX", 32.814, -96.9489, "irving texas"],
  ["Dallas, TX", 32.7767, -96.797, "highland park dallas", "irving dallas"],
  ["Austin, TX", 30.2672, -97.7431],
  ["Brownsville, TX", 25.9017, -97.4975, "brownsville", "starbase"],
  ["Houston, TX", 29.7604, -95.3698],
  ["Lafayette, LA", 30.2241, -92.0198, "lafayette parish"],
  ["Tampa, FL", 27.9506, -82.4572, "tampa"],
  ["Jacksonville, FL", 30.3322, -81.6557, "jacksonville florida"],
  ["Miami, FL", 25.7617, -80.1918],
  ["Huntsville, AL", 34.7304, -86.5861, "huntsville", "triana madison county"],
  ["Birmingham, UK", 52.4862, -1.8904, "birmingham united kingdom", "birmingham england", "west midlands"],
  ["Birmingham, AL", 33.5186, -86.8104, "birmingham", "malvern geneva"],
  ["Atlanta, GA", 33.749, -84.388],
  ["Charlotte, NC", 35.2271, -80.8431],
  ["Mooresville, NC", 35.5849, -80.8101],
  ["Raleigh-Durham, NC", 35.7796, -78.6382],
  ["Nashville, TN", 36.1627, -86.7816],
  ["Memphis, TN", 35.1495, -90.049, "memphis", "bartlett shelby"],
  ["Chicago, IL", 41.8781, -87.6298],
  ["Detroit, MI", 42.3314, -83.0458],
  ["Columbus, OH", 39.9612, -82.9988],
  ["Indianapolis, IN", 39.7684, -86.1581],
  ["Milwaukee, WI", 43.0389, -87.9065, "saint francis milwaukee"],
  ["Kansas City, MO", 39.0997, -94.5786],
  ["Philadelphia, PA", 39.9526, -75.1652],
  ["Pittsburgh, PA", 40.4406, -79.9959, "pittsburgh", "pennsylvania us"],
  ["Buffalo, NY", 42.8864, -78.8784, "cheektowaga", "erie county"],
  ["Jersey City, NJ", 40.7178, -74.0431],
  [
    "Wilmington, DE", 39.7391, -75.5398, "wilmington delaware", "wilmington new castle", "newark new castle",
    "manor new castle"
  ],
  ["Boston, MA", 42.3601, -71.0589, "east boston"],
  ["Baltimore, MD", 39.2904, -76.6122],
  ["Vienna, Austria", 48.2082, 16.3738, "vienna at", "wien"],
  ["Northern Virginia", 38.8462, -77.3064, "rosslyn arlington"],
  ["Maryland", 39.0458, -76.6413],
  ["Alaska", 64.2008, -149.4937, "alaska us"],
  [
    "United States", 39.8283, -98.5795, "remote teleworker us", "remote us", "location negotiable", "us remote",
    "united states remote", "united states", "usa"
  ],
  ["Toronto, Canada", 43.6532, -79.3832, "toronto"],
  [
    "Mississauga, Canada", 43.589, -79.6441, "mississauga", "markham ontario", "markham on canada", "markham canada",
    "brampton ontario", "brampton on canada", "brampton canada"
  ],
  ["Vancouver, Canada", 49.2827, -123.1207, "vancouver", "burnaby", "surrey bc", "richmond bc"],
  ["Montreal, Canada", 45.5017, -73.5673, "montreal"],
  ["Ottawa, Canada", 45.4215, -75.6972, "ottawa", "kanata"],
  ["Calgary, Canada", 51.0447, -114.0719, "calgary"],
  ["Edmonton, Canada", 53.5461, -113.4938, "edmonton"],
  ["Waterloo, Canada", 43.4643, -80.5204, "waterloo ontario", "waterloo on canada", "kitchener"],
  ["London, Canada", 42.9849, -81.2453, "london ontario", "london on canada"],
  ["Canada", 56.1304, -106.3468, "canada"],
  ["Mexico City, Mexico", 19.4326, -99.1332],
  ["Guadalajara, Mexico", 20.6597, -103.3496],
  ["Monterrey, Mexico", 25.6866, -100.3161],
  ["Mexico", 23.6345, -102.5528, "mexico"],
  ["Guatemala City, Guatemala", 14.6349, -90.5069],
  ["Guatemala", 15.7835, -90.2308, "guatemala"],
  ["Belize", 17.1899, -88.4976, "belize"],
  ["San Salvador, El Salvador", 13.6929, -89.2182],
  ["El Salvador", 13.7942, -88.8965, "el salvador"],
  ["Tegucigalpa, Honduras", 14.0723, -87.1921],
  ["Honduras", 15.2, -86.2419, "honduras"],
  ["Managua, Nicaragua", 12.115, -86.2362],
  ["Nicaragua", 12.8654, -85.2072, "nicaragua"],
  ["San José, Costa Rica", 9.9281, -84.0907],
  ["Costa Rica", 9.7489, -83.7534, "costa rica"],
  ["Panama City, Panama", 8.9824, -79.5199],
  ["Panama", 8.538, -80.7821, "panama"],
  ["Central America", 12.769, -85.6024, "central america", "centroamerica", "america central", "centro america"],
  ["São Paulo, Brazil", -23.5505, -46.6333, "sao paulo sp", "sao paulo brasil"],
  ["Rio de Janeiro, Brazil", -22.9068, -43.1729],
  ["Brasília, Brazil", -15.7975, -47.8919, "brasilia", "brasilia df"],
  ["Brazil", -14.235, -51.9253, "brazil", "brasil"],
  ["Buenos Aires, Argentina", -34.6037, -58.3816],
  ["Argentina", -38.4161, -63.6167, "argentina"],
  ["Santiago, Chile", -33.4489, -70.6693],
  ["Chile", -35.6751, -71.543, "chile"],
  ["Bogotá, Colombia", 4.711, -74.0721],
  ["Medellín, Colombia", 6.2476, -75.5658],
  ["Colombia", 4.5709, -74.2973, "colombia"],
  ["Lima, Peru", -12.0464, -77.0428],
  ["Peru", -9.19, -75.0152, "peru"],
  ["Quito, Ecuador", -0.1807, -78.4678],
  ["Guayaquil, Ecuador", -2.1894, -79.8891],
  ["Ecuador", -1.8312, -78.1834, "ecuador"],
  ["Montevideo, Uruguay", -34.9011, -56.1645],
  ["Uruguay", -32.5228, -55.7658, "uruguay"],
  ["Asunción, Paraguay", -25.2637, -57.5759],
  ["Paraguay", -23.4425, -58.4438, "paraguay"],
  ["La Paz, Bolivia", -16.5, -68.15],
  ["Santa Cruz, Bolivia", -17.8146, -63.1561],
  ["Bolivia", -16.2902, -63.5887, "bolivia"],
  ["Santo Domingo, Dominican Republic", 18.4861, -69.9312, "santo domingo do", "santo domingo dr"],
  ["Dominican Republic", 18.7357, -70.1627, "dominican republic", "republica dominicana"],
  ["Kingston, Jamaica", 17.9714, -76.7931],
  ["Jamaica", 18.1096, -77.2975, "jamaica"],
  ["San Juan, Puerto Rico", 18.4655, -66.1057],
  ["Puerto Rico", 18.2208, -66.5901, "puerto rico"],
  ["Caribbean", 15, -73, "caribbean", "caribe", "west indies"],
  [
    "Latin America", -15.7801, -47.9292, "latam", "latin america", "south america", "america latina",
    "america do sul", "latinoamerica"
  ],
  [
    "East London, South Africa", -33.0153, 27.9116, "east london buffalo city", "east london eastern cape",
    "east london za"
  ],
  ["London, UK", 51.5072, -0.1276],
  ["Manchester, UK", 53.4808, -2.2426, "manchester england", "manchester united kingdom", "greater manchester"],
  ["Edinburgh, UK", 55.9533, -3.1883, "edinburgh"],
  ["Glasgow, UK", 55.8642, -4.2518, "glasgow"],
  ["Bristol, UK", 51.4545, -2.5879, "bristol england", "bristol united kingdom"],
  ["Leeds, UK", 53.8008, -1.5491, "leeds"],
  ["Cambridge, UK", 52.2053, 0.1218, "cambridge england", "cambridge united kingdom", "cambridgeshire"],
  ["Reading, UK", 51.4543, -0.9781, "reading berkshire", "reading england", "reading united kingdom"],
  ["Belfast, UK", 54.5973, -5.9301, "belfast"],
  [
    "United Kingdom", 54, -2, "united kingdom", "great britain", "scotland", "northern ireland", "uk remote",
    "remote uk"
  ],
  ["Amsterdam, Netherlands", 52.3676, 4.9041, "amsterdam"],
  ["Rotterdam, Netherlands", 51.9244, 4.4777, "rotterdam"],
  ["Utrecht, Netherlands", 52.0907, 5.1214, "utrecht"],
  ["Eindhoven, Netherlands", 51.4416, 5.4697, "eindhoven"],
  ["The Hague, Netherlands", 52.0705, 4.3007, "the hague", "den haag", "s gravenhage"],
  ["Netherlands", 52.1326, 5.2913, "netherlands", "nederland", "noord holland", "zuid holland"],
  ["Warsaw, Poland", 52.2297, 21.0122, "warsaw", "warszawa"],
  ["Kraków, Poland", 50.0647, 19.945, "krakow", "cracow"],
  ["Wrocław, Poland", 51.1079, 17.0385, "wroclaw"],
  ["Gdańsk, Poland", 54.352, 18.6466, "gdansk"],
  ["Poznań, Poland", 52.4064, 16.9252, "poznan"],
  ["Katowice, Poland", 50.2649, 19.0238, "katowice"],
  ["Poland", 51.9194, 19.1451, "poland", "polska"],
  ["Copenhagen, Denmark", 55.6761, 12.5683, "copenhagen", "kobenhavn"],
  ["Aarhus, Denmark", 56.1629, 10.2039, "aarhus"],
  ["Denmark", 56.2639, 9.5018, "denmark", "danmark"],
  ["Stockholm, Sweden", 59.3293, 18.0686, "stockholm"],
  ["Gothenburg, Sweden", 57.7089, 11.9746, "gothenburg", "goteborg"],
  ["Malmö, Sweden", 55.605, 13.0038, "malmo"],
  ["Sweden", 60.1282, 18.6435, "sweden", "sverige"],
  ["Helsinki, Finland", 60.1699, 24.9384, "helsinki", "espoo"],
  ["Tampere, Finland", 61.4978, 23.761, "tampere"],
  ["Finland", 61.9241, 25.7482, "finland", "suomi"],
  ["Oslo, Norway", 59.9139, 10.7522, "oslo"],
  ["Bergen, Norway", 60.3913, 5.3221, "bergen no"],
  ["Norway", 60.472, 8.4689, "norway", "norge"],
  ["Brussels, Belgium", 50.8503, 4.3517, "brussels", "bruxelles", "brussel"],
  ["Antwerp, Belgium", 51.2194, 4.4025, "antwerp", "antwerpen"],
  ["Ghent, Belgium", 51.0543, 3.7174, "ghent", "gent"],
  ["Belgium", 50.5039, 4.4699, "belgium", "belgie", "belgique"],
  ["Dublin, Ireland", 53.3498, -6.2603, "dublin ie", "county dublin"],
  ["Cork, Ireland", 51.8985, -8.4756, "county cork"],
  ["Galway, Ireland", 53.2707, -9.0568, "galway"],
  ["Ireland", 53.1424, -7.6921, "ireland", "eire"],
  ["Graz, Austria", 47.0707, 15.4395, "graz"],
  ["Austria", 47.5162, 14.5501, "austria", "osterreich"],
  ["Lisbon, Portugal", 38.7223, -9.1393, "lisbon", "lisboa"],
  ["Porto, Portugal", 41.1579, -8.6291, "porto pt"],
  ["Portugal", 39.3999, -8.2245, "portugal"],
  ["Auckland, New Zealand", -36.8485, 174.7633, "auckland"],
  ["Wellington, New Zealand", -41.2865, 174.7762, "wellington nz"],
  ["Christchurch, New Zealand", -43.5321, 172.6362, "christchurch nz", "christchurch canterbury"],
  ["New Zealand", -40.9006, 174.886, "new zealand"],
  ["Johannesburg, South Africa", -26.2041, 28.0473, "johannesburg", "sandton"],
  ["Cape Town, South Africa", -33.9249, 18.4241, "cape town"],
  ["Pretoria, South Africa", -25.7479, 28.2293, "pretoria"],
  ["South Africa", -30.5595, 22.9375, "south africa"],
  ["Berlin, Germany", 52.52, 13.405],
  ["Hamburg, Germany", 53.5511, 9.9937, "hamburg"],
  ["Munich, Germany", 48.1351, 11.582],
  ["Frankfurt, Germany", 50.1109, 8.6821, "frankfurt am main"],
  ["Cologne, Germany", 50.9375, 6.9603, "cologne", "koln", "koeln"],
  ["Stuttgart, Germany", 48.7758, 9.1829, "stuttgart"],
  ["Düsseldorf, Germany", 51.2277, 6.7735, "dusseldorf", "duesseldorf"],
  ["Germany", 51.1657, 10.4515, "germany", "deutschland"],
  ["Paris, France", 48.8566, 2.3522],
  ["Lyon, France", 45.764, 4.8357, "lyon", "limonest"],
  ["Lille, France", 50.6292, 3.0573, "lille", "la madeleine", "roubaix", "hauts de france", "nord"],
  ["Toulouse, France", 43.6047, 1.4442, "toulouse", "haute garonne"],
  ["Montpellier, France", 43.6108, 3.8767, "montpellier", "herault"],
  ["Aix-en-Provence, France", 43.5297, 5.4474, "aix en provence"],
  ["Marseille, France", 43.2965, 5.3698, "marseille", "allauch"],
  ["Toulon, France", 43.1242, 5.928, "toulon", "var"],
  ["France", 46.2276, 2.2137, "france"],
  ["Madrid, Spain", 40.4168, -3.7038],
  ["Barcelona, Spain", 41.3874, 2.1686],
  ["Valencia, Spain", 39.4699, -0.3763, "valencia es"],
  ["Seville, Spain", 37.3891, -5.9845],
  ["Bilbao, Spain", 43.263, -2.935],
  ["Málaga, Spain", 36.7213, -4.4214],
  ["Zaragoza, Spain", 41.6488, -0.8891],
  ["Palma, Spain", 39.5696, 2.6502],
  ["Albacete, Spain", 38.9942, -1.8564, "albacete"],
  ["Vitoria-Gasteiz, Spain", 42.8467, -2.6727, "vitoria gasteiz", "alava"],
  ["Spain", 40.4637, -3.7492, "spain", "espana"],
  ["Milan, Italy", 45.4642, 9.19],
  ["Rome, Italy", 41.9028, 12.4964, "rome", "roma"],
  ["Turin, Italy", 45.0703, 7.6869, "turin", "torino"],
  ["Italy", 41.8719, 12.5674, "italy", "italia"],
  ["Zurich, Switzerland", 47.3769, 8.5417],
  ["Bern, Switzerland", 46.948, 7.4474, "bern mittelland", "zollikofen", "koniz"],
  ["Basel, Switzerland", 47.5596, 7.5886, "basel", "basel city", "basel landschaft", "liestal"],
  ["Geneva, Switzerland", 46.2044, 6.1432, "geneva", "genf"],
  ["Lausanne, Switzerland", 46.5197, 6.6323, "lausanne"],
  ["St. Gallen, Switzerland", 47.4245, 9.3767, "st gallen", "sankt gallen", "teufen"],
  ["Aarau, Switzerland", 47.3904, 8.0457, "aarau"],
  ["Schwyz, Switzerland", 47.0207, 8.6541, "schwyz"],
  ["Lucerne, Switzerland", 47.0502, 8.3093, "lucerne", "luzern", "kriens"],
  ["Chur, Switzerland", 46.8508, 9.532, "chur", "plessur"],
  ["Sarnen, Switzerland", 46.8961, 8.2453, "sarnen", "obwalden"],
  ["Fribourg, Switzerland", 46.8065, 7.1619, "fribourg", "villars sur glane", "saane"],
  ["Switzerland", 46.8182, 8.2275, "switzerland", "schweiz", "suisse", "svizzera"],
  ["Sydney, Australia", -33.8688, 151.2093, "sydney", "new south wales"],
  ["Melbourne, Australia", -37.8136, 144.9631, "melbourne", "victoria australia"],
  ["Brisbane, Australia", -27.4698, 153.0251, "brisbane", "queensland australia"],
  ["Perth, Australia", -31.9523, 115.8613, "perth wa australia", "perth western australia"],
  ["Adelaide, Australia", -34.9285, 138.6007, "adelaide", "south australia"],
  ["Canberra, Australia", -35.2809, 149.13, "canberra", "australian capital territory"],
  ["Australia", -25.2744, 133.7751, "australia", "australian remote", "remote australia"],
  ["Hyderabad, India", 17.385, 78.4867, "hyderabad"],
  ["Bengaluru, India", 12.9716, 77.5946, "bengaluru", "bangalore"],
  ["Mumbai, India", 19.076, 72.8777, "mumbai", "navi mumbai"],
  ["Pune, India", 18.5204, 73.8567, "pune"],
  ["Chennai, India", 13.0827, 80.2707, "chennai"],
  ["Gurugram, India", 28.4595, 77.0266, "gurugram", "gurgaon"],
  ["Noida, India", 28.5355, 77.391, "noida"],
  ["New Delhi, India", 28.6139, 77.209, "new delhi", "delhi india", "delhi ncr", "delhi dl india"],
  ["Kolkata, India", 22.5726, 88.3639, "kolkata"],
  ["Kochi, India", 9.9312, 76.2673, "kochi ernakulam", "kochi kerala", "kochi kl india"],
  ["Indore, India", 22.7196, 75.8577, "indore"],
  ["Ahmedabad, India", 23.0225, 72.5714, "ahmedabad"],
  ["India", 20.5937, 78.9629, "india"],
  ["Singapore", 1.3521, 103.8198, "singapore"],
  ["Cebu City, Philippines", 10.3157, 123.8854, "cebu city"],
  ["Manila, Philippines", 14.5995, 120.9842, "manila"],
  ["Seoul, South Korea", 37.5665, 126.978, "seoul"],
  ["Tel Aviv, Israel", 32.0853, 34.7818, "tel aviv"],
  ["Japan", 36.2048, 138.2529, "japan remote"]
] as const satisfies readonly Coordinate[];

type PinLabel = (typeof locationCoordinates)[number][0];

export const mapLocationLabels = locationCoordinates.map(([label]) => label);

const searchableLocationCoordinates = locationCoordinates.map(([label, latitude, longitude, ...keys]) => {
  const normalizedLabel = normalizeLocation(label);
  const isCity = label.includes(",");
  const country = countryOfLabel(label);
  return {
    pin: { label, latitude, longitude },
    normalizedLabel,
    // A region label is not a key, because "Kochi, Japan" is not the Japan pin.
    normalizedKeys: [...(isCity ? [normalizedLabel] : []), ...metroPinKeywords(label), ...keys],
    country,
    // A trailing US state rules out these pins, as in "Peru, IL".
    yieldsToUsState: country
      ? { everywhere: true, pins: true, "city-pins": isCity, never: false }[country.usStateWins]
      : ["Caribbean", "Central America"].includes(label)
  };
});

const unitedStates = searchableLocationCoordinates.find(({ country }) => country?.code === "US");

type SearchableCoordinate = (typeof searchableLocationCoordinates)[number];

const germanLocationKeys = [
  ...searchableLocationCoordinates
    .filter(({ country }) => country?.code === "DE")
    .flatMap(({ normalizedKeys }) => normalizedKeys),
  // German cities without a pin.
  "dresden",
  "leipzig",
  "bremen"
];

export function hasGermanLocationEvidence(location: string, mapLocation?: JobMapLocation) {
  const normalized = normalizeLocation(location);
  return /(?:^|, )Germany$/.test(mapLocation?.label ?? "")
    || germanLocationKeys.some((key) => containsKey(normalized, key));
}

export function resolveJobMapLocation(location: string): JobMapLocation | undefined {
  const fullLocation = normalizeLocation(location);
  const parts = location.split(";").map(normalizeLocation);

  for (const [index, part] of parts.entries()) {
    // "Paris; TX" lists a city and its state apart.
    const next = parts[index + 1] ?? "";
    const context = isUsStateOnly(next) ? `${part} ${next}` : part;
    const match = countryNamed(part)?.code === "US"
      ? unitedStates
      : searchableLocationCoordinates.find((coordinate) =>
        matchesCoordinate(coordinate, part, fullLocation)
        && !isNamesake(coordinate, context, fullLocation)
        && !isInUsState(coordinate, context));
    if (match) return { ...match.pin };
  }
  return undefined;
}

function matchesCoordinate(coordinate: SearchableCoordinate, part: string, fullLocation: string) {
  const { normalizedKeys, normalizedLabel } = coordinate;
  return normalizedLabel === part
    || normalizedKeys.some((key) =>
      containsKey(part, key) || (containsKey(fullLocation, key) && containsKey(key, part)));
}

type NamesakeTest = (context: string, fullLocation: string) => boolean;

/** Other places that share the name of one pin. */
const pinNamesakes: Partial<Record<PinLabel, NamesakeTest>> = {
  "San Jose, CA": (context, fullLocation) =>
    (containsKey(fullLocation, "costa rica") || containsKey(fullLocation, "san jose cr"))
    && !(getUsStateSuffix(context) === "ca" || containsKey(context, "california")),
  "London, UK": (context) => containsKey(context, "south africa"),
  Canada: isLaCanadaUsCity
};

/** Other places that share the name of a country, for all of its pins. */
const countryNamesakes: Partial<Record<CountryCode, NamesakeTest>> = {
  IE: (context) => containsKey(context, "northern ireland"),
  JM: isJamaicaUsNeighborhood,
  MX: isNewMexicoUsLocation,
  PA: isAmbiguousPanamaCity
};

function isNamesake({ country, pin }: SearchableCoordinate, context: string, fullLocation: string) {
  const matches = pinNamesakes[pin.label] ?? (country && countryNamesakes[country.code]);
  return matches?.(context, fullLocation) ?? false;
}

/** Whether the text ends in a US state, so a foreign pin's name means a US town. */
function isInUsState({ country, pin: { label }, yieldsToUsState }: SearchableCoordinate, context: string) {
  const state = yieldsToUsState ? trailingUsState(context) : undefined;
  if (state === undefined) return false;
  if (hasUsCountryToken(context) || country?.usStateWins === "everywhere" || label === "Canada") return true;
  // "Berlin, DE" and "Pune, IN" end in a country code, and Tamil Nadu shares its code with Tennessee.
  return state !== country?.code.toLowerCase() && !(state === "tn" && label === "Chennai, India");
}

function countryOfLabel(label: string) {
  return countryNamed(normalizeLocation(label.slice(label.lastIndexOf(",") + 1)));
}

function containsKey(normalizedLocation: string, key: string) {
  return ` ${normalizedLocation} `.includes(` ${key} `);
}

function normalizeLocation(value: string) {
  return foldDiacritics(value)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
