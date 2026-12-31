export const powerShellSysadminSearchQueries = [
  "powershell administrator",
  "powershell systems administrator",
  "powershell system administrator",
  "powershell systems engineer",
  "powershell sysadmin",
  "windows sysadmin powershell"
];

export const powerShellSysadminTitleFilters = [
  "PowerShell Administrator",
  "PowerShell Systems Administrator",
  "PowerShell System Administrator",
  "PowerShell Systems Engineer",
  "PowerShell Sysadmin",
  "Windows Sysadmin PowerShell"
];

export const defaultEndpointSearchQueries = [
  "endpoint engineer",
  "endpoint administrator",
  "desktop engineer",
  "desktop administrator",
  "desktop systems engineer",
  "systems engineer macos",
  "macos engineer",
  "windows engineer",
  "windows endpoint engineer",
  "client platform engineer",
  "client platform",
  "client infrastructure engineer",
  "client infrastructure",
  "client engineering",
  "end user computing engineer",
  "digital workplace engineer",
  "digital workplace",
  "employee experience engineer",
  "employee experience technology",
  "digital employee experience",
  "corporate engineering",
  "enterprise engineering",
  "device trust engineer",
  "device trust",
  "zero-touch deployment",
  "zero touch deployment",
  "it systems engineer",
  "tech operations engineer",
  "tech operations",
  "technology operations engineer",
  "workplace engineer",
  "endpoint spezialist",
  "intune spezialist",
  "client management spezialist",
  "it arbeitsplatz",
  "ingeniero intune",
  "ingeniero mdm",
  "ingeniero endpoint",
  "tecnico intune",
  "especialista intune",
  "system engineer workplace",
  ...powerShellSysadminSearchQueries,
  "intune engineer",
  "jamf engineer",
  "sccm engineer",
  "mdm engineer"
];

export const monitoredCompanyNames = [
  "Kandji",
  "Fleet",
  "NinjaOne",
  "Addigy",
  "Mosyle",
  "CrowdStrike",
  "SentinelOne",
  "Palo Alto Networks",
  "1Password",
  "Bitwarden",
  "BeyondTrust",
  "Apple",
  "Microsoft",
  "Adobe",
  "Salesforce",
  "ServiceNow",
  "Block",
  "Capital One",
  "Bloomberg",
  "Netflix"
];

export const defaultCompanyJobQueries = monitoredCompanyNames.map(
  (company) => `${company} endpoint engineer`
);

/** Terms short enough for boards that match any word of the query. */
export const remoteBoardQueries = [
  "intune",
  "jamf",
  "mdm",
  "uem",
  "euc",
  "sccm",
  "tanium",
  "autopilot",
  "endpoint engineer"
];
