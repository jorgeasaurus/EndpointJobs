import { cleanText } from "../shared";

export type WorkdaySite = {
  name: string;
  url: string;
  queries: readonly string[];
  details:
    /** Every job needs its details; any failure rejects the snapshot. */
    | "required"
    /** Read details, but list the job without them when they fail. */
    | "preferred"
    /** Publish search results only. */
    | "never";
};

type DefaultSite = Omit<WorkdaySite, "details"> & {
  /** Rejects the snapshot when a job's details are missing. */
  fetchDetails?: true;
};

/** The tenant name in the API path is always the first part of the host name. */
function workdaySite(name: string, host: string, path: string, queries: readonly string[]): DefaultSite {
  const [tenant] = host.split(".");
  return { name, url: `https://${host}.myworkdayjobs.com/wday/cxs/${tenant}/${path}/jobs`, queries };
}

export const defaultWorkdaySites: readonly DefaultSite[] = [
  workdaySite("Accenture", "accenture.wd103", "AccentureCareers", [
    "Intune Engineer", "Endpoint Engineer", "Client Engineering", "End User Computer", "Workplace Engineer"
  ]),
  workdaySite("Goodwin", "goodwinprocter.wd5", "External_Careers", [
    "Manager Desktop Engineering", "Desktop Engineering", "Endpoint Engineer"
  ]),
  workdaySite("GDIT", "gdit.wd5", "External_Career_Site", [
    "Endpoint Engineer", "Endpoint", "Intune", "Desktop Engineer"
  ]),
  workdaySite("UT Austin", "utaustin.wd1", "UTstaff", ["Senior Endpoint Engineer", "Endpoint Engineer", "Intune"]),
  workdaySite("Blue Origin", "blueorigin.wd5", "BlueOrigin", [
    "Endpoint Experience Administrator", "Endpoint Experience", "Intune"
  ]),
  workdaySite("Dexcom", "dexcom.wd1", "Dexcom", [
    "Sr Staff Desktop Systems Engineer", "Desktop Systems Engineer", "Endpoint Engineer"
  ]),
  workdaySite("Leidos", "leidos.wd5", "External", [
    "End-Point Protection Engineer", "Endpoint Protection Engineer", "Endpoint Engineer",
    "Unified Endpoint Management"
  ]),
  workdaySite("Booz Allen", "bah.wd1", "BAH_Jobs", [
    "Endpoint", "Desktop", "Client Engineering", "End User Computing", "Intune", "Jamf", "Mac", "SCCM"
  ]),
  workdaySite("HP", "hp.wd5", "ExternalCareerSite", [
    "Endpoint Agent", "Endpoint Privilege Management", "Endpoint", "Desktop", "Intune", "SCCM"
  ]),
  workdaySite("NVIDIA", "nvidia.wd5", "NVIDIAExternalCareerSite", [
    "Client Platform", "Client Platform Architect", "Endpoint", "Desktop", "End User Computing", "Jamf", "Mac"
  ]),
  workdaySite("Adobe", "adobe.wd5", "external_experienced", [
    "Digital Employee Experience", "Endpoint", "Desktop", "End User Computing", "Intune", "Client Engineering"
  ]),
  workdaySite("F5", "ffive.wd5", "f5jobs", ["Senior MDM Engineer", "Systems and Platform Administrator"]),
  workdaySite("Allstate", "allstate.wd5", "Allstate_Careers", ["Exposure Intelligence Analyst Endpoint Identity"]),
  workdaySite("Gartner", "gartner.wd5", "EXT", ["Windows Endpoint"]),
  workdaySite("Nordic Consulting", "nordic.wd1", "Nordic", ["MDM Engineer III"]),
  workdaySite("SHI", "shi.wd12", "shicareers", ["endpoint Security"]),
  workdaySite("Circle", "circle.wd1", "Circle", ["Senior Manager Endpoint Trusted Environments"]),
  workdaySite("Jabil", "jabil.wd5", "Jabil_Careers", [
    "Endpoint", "Endpoints", "Endpoint Security", "Intune", "SCCM", "Desktop"
  ]),
  workdaySite("Vanguard", "vanguard.wd5", "vanguard_external", [
    "Windows Endpoint", "Intune", "Jamf", "SCCM", "Desktop Engineer", "End User Computing"
  ]),
  workdaySite("CACI", "caci.wd1", "External", [
    "Endpoint Systems", "Endpoint Engineer", "Intune", "MECM", "SCCM", "Windows Endpoint", "macOS"
  ]),
  workdaySite("KBR", "kbr.wd5", "KBR_Careers", [
    "End User Compute Engineer", "End User Compute", "Windows Endpoint", "SCCM", "Desktop Engineer",
    "End User Computing"
  ]),
  workdaySite("The Hartford", "thehartford.wd5", "Careers_External", [
    "End User Engineering", "Intune", "Windows Endpoint", "EUC", "SCCM"
  ]),
  workdaySite("RBC", "rbc.wd3", "RBCGLOBAL1", [
    "Endpoint Security", "Mobile Device Management", "Intune", "Jamf", "SCCM", "Windows Endpoint"
  ]),
  workdaySite("Autodesk", "autodesk.wd1", "Ext", [
    "Digital Workplace Services Specialist", "Digital Workplace", "Jamf", "End User Computing"
  ]),
  workdaySite("Capital One", "capitalone.wd12", "Capital_One", [
    "Endpoint Security", "Endpoint", "Intune", "Jamf", "Desktop", "Digital Workplace"
  ]),
  workdaySite("Thermo Fisher", "thermofisher.wd5", "ThermoFisherCareers", [
    "Endpoint Services", "Endpoint", "Desktop", "Intune", "SCCM", "End User Computing"
  ]),
  workdaySite("Chatham Financial", "chathamfinancial.wd501", "ChathamFinancial", [
    "Digital Workplace Service Engineer", "Digital Workplace Engineer", "Endpoint", "Intune"
  ]),
  workdaySite("Austal USA", "austalusa.wd1", "austal", ["Desktop Engineer", "Endpoint", "Intune", "SCCM"]),
  workdaySite("MBDA Italy", "mbda.wd3", "MBDA-Italy", [
    "Digital Workplace", "User Support Specialist", "Endpoint", "Intune"
  ]),
  workdaySite("Velera", "velera.wd5", "VeleraCareers", ["Windows Platform", "Endpoint", "Intune", "Desktop Engineer"]),
  workdaySite("Pacific Life", "pacificlife.wd1", "PacificLifeCareers", [
    "Windows Infrastructure", "Endpoint", "Intune", "Desktop"
  ]),
  workdaySite("General Motors", "generalmotors.wd5", "Careers_GM", [
    "Global Design IT", "Endpoint Engineer", "Client Platform", "Digital Workplace", "Intune"
  ]),
  workdaySite("GEICO", "geico.wd1", "External", ["Endpoint", "Intune"]),
  ...[
    workdaySite("SC Johnson", "scj.wd5", "External_Career_Site", ["Endpoint"]),
    workdaySite("U.S. Bank", "usbank.wd1", "US_Bank_Careers", ["Intune"]),
    workdaySite("IFF", "iff.wd5", "iff_careers", ["Endpoint"]),
    workdaySite("Greenberg Traurig", "gtlaw.wd1", "GTLAW", ["Endpoint"]),
    workdaySite("Morgan Stanley", "ms.wd5", "External", ["Windows Infrastructure", "Endpoint"]),
    workdaySite("Accurate Background", "accurateb.wd108", "Accurate_Careers", [
      "Technical Operations", "Endpoint", "Intune"
    ]),
    workdaySite("Tempus AI", "tempus.wd5", "Tempus_Careers", ["Endpoint"])
  ].map((site) => ({ ...site, fetchDetails: true as const }))
];

/** The sites in JOB_WORKDAY_SITES ("Name|url|query;query|details", separated by ";;"), or the defaults. */
export function getWorkdaySites(): WorkdaySite[] {
  const configured = process.env.JOB_WORKDAY_SITES;
  if (!configured) {
    return defaultWorkdaySites.map(({ fetchDetails, ...site }) => (
      { ...site, details: fetchDetails ? "required" : "preferred" }
    ));
  }
  const entries = configured.split(";;").map((entry) => entry.trim()).filter(Boolean);
  if (entries.length === 0) throw new Error("JOB_WORKDAY_SITES must include at least one site");
  return entries.map(parseSite);
}

function parseSite(entry: string): WorkdaySite {
  const [rawName, rawUrl, rawQueries = "", detailFlag] = entry.split("|");
  const name = cleanText(rawName);
  const url = cleanText(rawUrl);
  const queries = rawQueries.split(";").map(cleanText).filter(Boolean);
  if (!name || !URL.canParse(url) || queries.length === 0) throw new Error(`Invalid JOB_WORKDAY_SITES entry: ${entry}`);
  return { name, url, queries, details: detailFlag === undefined ? inheritDetails(url) : parseDetails(detailFlag) };
}

function inheritDetails(url: string) {
  const known = defaultWorkdaySites.find((site) => site.url === url.replace(/\/+$/, ""));
  return known?.fetchDetails ? "required" : "preferred";
}

function parseDetails(flag: string) {
  switch (cleanText(flag).toLowerCase()) {
    case "true": return "required";
    case "false": return "never";
    default: throw new Error(`Invalid JOB_WORKDAY_SITES fetchDetails flag: ${flag}`);
  }
}
