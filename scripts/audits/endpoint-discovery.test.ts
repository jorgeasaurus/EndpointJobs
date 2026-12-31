import assert from "node:assert/strict";
import test from "node:test";
import { deriveMatchReasons, derivePlatforms, deriveTools, inferRoleFamily, isEndpointRelevant, normalizeSearchText } from "../job-refresh/shared";
import { endpointToolDefinitions, identifiesEndpointRole, managementTools } from "../../src/lib/job-taxonomy";

function matches(title: string, description: string) {
  const text = normalizeSearchText(`${title} ${description}`);
  return isEndpointRelevant(text, title, deriveTools(text));
}

test("management platforms and PowerShell are the tools that identify an endpoint role", () => {
  assert.deepEqual(
    endpointToolDefinitions.filter(identifiesEndpointRole).map(({ tool }) => tool),
    ["Jamf", "Intune", "SCCM", "Fleet MDM", "Kandji", "NinjaOne", "Workspace ONE", "Tanium", "Autopilot", "PowerShell"]
  );
  assert.deepEqual(managementTools, ["Jamf", "Intune", "SCCM", "Fleet MDM", "Kandji", "NinjaOne", "Workspace ONE", "Tanium", "Autopilot"]);
});

test("IT platform and lead specialist roles require endpoint responsibilities", () => {
  assert.equal(matches("Senior IT Platform and Automation Engineer", "Own Jamf and Intune device lifecycle, zero-touch onboarding and endpoint patch compliance."), true);
  assert.equal(matches("Lead IT Specialist", "Manage Kandji for Mac and Intune for Windows, encryption and OS updates."), true);
  assert.equal(matches("Staff IT Systems Engineer", "Own Endpoint Engineering and Digital Workplace; execute device management across macOS, Windows, and mobile platforms."), true);
  assert.equal(matches("Senior IT Platform and Automation Engineer", "Build finance workflow integrations and business reporting."), false);
  assert.equal(matches("Lead IT Specialist", "Maintain ERP accounting and procurement workflows."), false);
  assert.equal(matches("IT Service Desk Engineer", "Tier 2 support for Jamf and Intune devices."), false);
  assert.equal(matches("Software Engineer", "Build endpoint product integrations with Intune."), false);
});

test("trading systems scripting does not imply employee endpoint ownership", () => {
  for (const title of ["Options Trading Systems Engineer", "Trade Systems Engineer", "Trading Systems Engineer (Event Driven Trading)", "Trade System Engineer", "Trading System Engineer", "Trading-System Engineer", "Trade-System Engineer"]) {
    assert.equal(matches(title, "Support low latency trading infrastructure with Python, Bash and PowerShell."), false);
  }
  for (const title of ["Endpoint Engineer - Trading Systems", "Endpoint Engineer - Trading System", "Endpoint Engineer - Trade Systems", "Endpoint Engineer - Trade System"]) {
    assert.equal(matches(title, "Manage Windows desktops with Intune."), true);
  }
});

test("corporate IT security, senior support and leadership roles require endpoint evidence", () => {
  for (const title of [
    "Senior IT Support Engineer",
    "Staff Corporate Security Engineer",
    "Security Engineer, Corp IT",
    "Director, IT",
    "Sr. Consultant, Professional Services (Microsoft Security)",
    "Senior Engineer, Technical Operations"
  ]) {
    assert.equal(matches(title, "Own endpoint management, device trust and Mac fleet patching with Jamf and Intune."), true);
    assert.equal(matches(title, "Manage cloud servers, budgets and business applications."), false);
  }
  assert.equal(matches("IT Help Desk Technician", "Use Intune to troubleshoot tickets."), false);
  assert.equal(matches("Customer Support Engineer", "Troubleshoot endpoint product integrations with Jamf."), false);
});

test("corporate endpoint security titles take precedence over Windows platform evidence", () => {
  for (const title of ["Staff Corporate Security Engineer", "Security Engineer, Corp IT"]) {
    assert.equal(inferRoleFamily(normalizeSearchText(`${title} Manage Windows devices with Jamf and Intune`), ["Jamf", "Intune"], ["Windows"]), "Endpoint Security");
  }
});

test("a posting that names no platform is not given one", () => {
  const text = normalizeSearchText("Endpoint Engineer Own endpoint lifecycle and device management.");
  const platforms = derivePlatforms(text);

  assert.deepEqual(platforms, []);
  assert.deepEqual(deriveMatchReasons(text, [], platforms), ["Endpoint engineering", "Device management"]);
  assert.deepEqual(deriveMatchReasons("", [], []), ["Endpoint role"]);
  assert.deepEqual(derivePlatforms(normalizeSearchText("Manage Windows and macOS endpoints")), ["macOS", "Windows"]);
});

test("the role family is Endpoint Engineering unless the posting says otherwise", () => {
  const familyOf = (value: string) => {
    const text = normalizeSearchText(value);
    return inferRoleFamily(text, deriveTools(text), derivePlatforms(text));
  };

  assert.equal(familyOf("Endpoint Engineer Own endpoint lifecycle with Intune."), "Endpoint Engineering");
  assert.equal(familyOf("Endpoint Engineer Manage Windows devices."), "Windows Platform");
  assert.equal(familyOf("Endpoint Engineer Manage macOS devices."), "macOS Platform");
  assert.equal(familyOf("Endpoint Engineer Run the Jamf tenant."), "macOS Platform");
});
