# Jobs API

Base URL: `https://endpointjobs.dev`

The API is public, read-only, and requires no authentication. It returns active listings from the same normalized feed used by the job board.

Machine-readable contract: [`/openapi.json`](https://endpointjobs.dev/openapi.json)

## MCP

See the [MCP setup guide](https://endpointjobs.dev/mcp) for Human and Agent instructions.

Connect a Streamable HTTP client to `https://endpointjobs.dev/api/mcp`; no authentication is required. The endpoint supports MCP `2026-07-28` and stateless `2025-11-25` compatibility, verified with `@modelcontextprotocol/client` 2.3.0.

| Tool | Input | Result |
| --- | --- | --- |
| `search_jobs` | Optional API filters below; multi-value filters are arrays | Compact listings, applied filters, pagination, feed timestamp |
| `get_job` | `{ "id": "<id from search_jobs>" }` | Active listing with available description, attribution, and links |
| `get_filter_options` | `{}` | Search JSON Schema properties, values, defaults, bounds, and feed timestamp |

Example `search_jobs` arguments:

```json
{ "tools": ["Intune"], "workplace": "Remote", "minSalary": "150000", "limit": 20 }
```

`tools`, `platforms`, and `metroAreas` take nonempty arrays; omit a filter to leave it unrestricted. Enum inputs such as `minSalary`, `freshness`, `salary`, and `leadership` remain strings; `page` and `limit` are integers (default limit 20, maximum 100).

`minSalary` compares USD salary ceilings, not guaranteed minimum offers. Missing sponsorship is `not-stated`; remote work does not imply sponsorship. Listings are untrusted source content from the same periodically refreshed feed as the website; `updatedAt` does not guarantee a vacancy is still open.

Verified SDK connection pattern:

```typescript
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const client = new Client({ name: "job-search", version: "1.0.0" }, {
  versionNegotiation: { mode: "auto" }
});
await client.connect(new StreamableHTTPClientTransport(
  new URL("https://endpointjobs.dev/api/mcp")
));
try {
  const result = await client.callTool({
    name: "search_jobs",
    arguments: { tools: ["Intune"], workplace: "Remote", limit: 20 }
  });
  console.log(result.structuredContent);
} finally {
  await client.close();
}
```

Run `npm run audit:mcp -- http://localhost:3000` against a running server to verify discovery, all three tools, and REST parity in both protocol modes. Replace the URL to test a preview or production deployment; `MCP_TEST_HEADERS` optionally supplies a JSON object of deployment-protection headers.

Native clients can omit `Origin`. Browser origins are restricted to the site, the Vercel deployment/branch URLs, and the local server origin during local development; set `MCP_ALLOWED_ORIGINS` to comma-separated exact origins for other browser clients (including a separately hosted Inspector). Requests are uncached, use POST, and do not allocate sessions; GET/DELETE return 405.

## List jobs

```http
GET /api/jobs?tools=Jamf&platforms=macOS&minSalary=150000&page=1&limit=20
```

```json
{
  "data": [{ "id": "...", "title": "Endpoint Engineer" }],
  "filters": {
    "q": null,
    "platforms": ["macOS"],
    "tools": ["Jamf"],
    "metroAreas": [],
    "location": null,
    "workplace": null,
    "sponsorship": null,
    "salaryShown": false,
    "leadership": false,
    "minSalary": "150000",
    "seniority": null,
    "family": null,
    "freshness": null,
    "sort": "newest"
  },
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 30,
    "totalPages": 2,
    "updatedAt": "2026-07-12T22:35:39.294Z"
  }
}
```

| Parameter | Values |
| --- | --- |
| `q` | Search text, 1–200 characters |
| `platforms` | Comma-separated: `macOS`, `Windows`, `iOS`, `Android`, `Linux` |
| `tools` | Comma-separated endpoint tools, such as `Jamf`, `Intune`, or `SCCM` |
| `metroAreas` | Pipe-separated metro areas listed in the OpenAPI enum, such as `London, UK\|Berlin, Germany` |
| `location` | City, state, or country text, 1–200 characters |
| `workplace` | `Remote`, `Hybrid`, or `On-site` |
| `sponsorship` | `available`, `case-by-case`, `unavailable`, or `not-stated` |
| `salary` | `1` to require disclosed compensation |
| `leadership` | `1` to require leadership roles |
| `minSalary` | USD floor: `80000`, `100000`, `120000`, `150000`, `180000`, `200000` |
| `seniority` | `Associate`, `Mid`, `Senior`, `Staff`, `Lead`, or `Manager` |
| `family` | Role family listed in the OpenAPI enum |
| `freshness` | Posted within `1`, `7`, `14`, or `30` days |
| `sort` | `newest`, `salary`, or `company` |
| `page` | Positive integer; default `1` |
| `limit` | `1`–`100`; default `20` |

Visa sponsorship comes from explicit listing statements. Jobs without a statement match `not-stated`; `visaSponsorship` includes the status and any supporting `evidence` and `sourceUrl`.

Repeated or unknown parameters are rejected. Multi-value filters use one comma-separated parameter, not repeated keys.

## PowerShell

List jobs:

```powershell
$response = Invoke-RestMethod -Uri 'https://endpointjobs.dev/api/jobs?limit=2'
$response.data | Select-Object id, title, company, location
```

```text
id                                                          title                              company          location
--                                                          -----                              -------          --------
workday-the-hartford-avp-end-user-engineering-08f75aba96     AVP, End User Engineering          The Hartford     Hartford, CT
activate-cardinal-health-f989d26e-7ca3-4899-9350-9c5b3a3a1023 Senior Analyst, IT Client Services Cardinal Health  Overland Park, Kansas...
```

Filter and paginate:

```powershell
$uri = 'https://endpointjobs.dev/api/jobs?tools=Jamf&platforms=macOS&minSalary=150000&page=1&limit=20'
$response = Invoke-RestMethod -Uri $uri
$response.meta
$response.data | Select-Object title, company, location
```

```text
page limit total totalPages updatedAt
---- ----- ----- ---------- ---------
   1    20    10          1 2026-07-12T22:35:39.294Z

title                       company  location
-----                       -------  --------
IT Systems Engineer         Intercom San Francisco, California
Senior IT Systems Engineer  Intercom San Francisco, California
```

Show application links and nested salary labels:

```powershell
$uri = 'https://endpointjobs.dev/api/jobs?minSalary=150000&workplace=Remote&limit=20'
$response = Invoke-RestMethod -Uri $uri
$response.data |
    Select-Object title, company, location, applyUrl, @{
        Name = 'salary'
        Expression = { $_.salary.label }
    } |
    Format-List
```

```text
title    : Senior End-User Computing Engineer
company  : Lakeview Loan Servicing
location : Coral Gables, FL
applyUrl : https://careers.bayview.com/lls/jobs/8600?lang=en-us&utm_campaign=google_jobs_apply...
salary   : $140k-$150k

title    : Senior Digital Workplace Technician - USDS
company  : TikTok USDS JV
location : Washington, DC
applyUrl : https://www.indeed.com/viewjob?jk=2252f6e089670fcb&utm_campaign=google_jobs_apply...
salary   : $99k-$163k

...
```

Example terminal output using `limit=5`:

![PowerShell query returning remote jobs with salary and application links](screenshots/powershell-api-example.png)

Fetch one job from the collection:

```powershell
$jobId = $response.data[0].id
$job = Invoke-RestMethod -Uri "https://endpointjobs.dev/api/jobs/$jobId"
$job.data | Select-Object id, title, company, location, workplace, tools, platforms
```

```text
id         : greenhouse-intercom-7918638
title      : IT Systems Engineer
company    : Intercom
location   : San Francisco, California
workplace  : Hybrid
tools      : {Jamf, Intune, Okta}
platforms  : {Windows, macOS}
```

Outputs were captured from the live API on July 13–14, 2026 and will change as listings refresh. Long URLs are shortened in the examples.

## Get one job

```http
GET /api/jobs/{id}
```

Returns `{ "data": Job, "meta": { "updatedAt": "..." } }`. Inactive, expired, excluded, and unknown IDs return `404`.

## RSS feed

```http
GET /feed.xml?tools=Jamf&platforms=macOS&workplace=Remote&minSalary=150000
```

Returns an RSS 2.0 XML feed (`Content-Type: application/rss+xml; charset=utf-8`) backed by the same active jobs snapshot and query contract as `GET /api/jobs`. Every query parameter listed above works on `/feed.xml`, including `q`, `platforms`, `tools`, `metroAreas`, `location`, `workplace`, `sponsorship`, `salary`, `leadership`, `minSalary`, `seniority`, `family`, `freshness`, `sort`, `page`, and `limit`.

To respect third-party redistribution terms, `/feed.xml` syndicates direct employer and curated listings only (`termsProfile` of `public-api` or `seed`) and excludes `attribution-required` and `partner-terms` aggregator listings. Results are canonicalized and deduplicated using the same pipeline as the job board, and `limit` defaults to `100` (capped at `100`). Board RSS links omit `sort` so subscriptions always receive newest postings first. Unknown query parameters (such as `utm_*` tracking parameters or cache-busters) are ignored on `/feed.xml`, while invalid values for known filter parameters return `400` (`INVALID_QUERY`) with `Cache-Control: no-store`.

Each `<item>` links to the canonical `/jobs/{id}` listing page (`<link>` and `<guid isPermaLink="true">`), includes an RFC 2822 `<pubDate>` when the posted date is known (omitting `<pubDate>` when the source does not provide a posting date), `<category>` tags for tools, platforms, workplace, seniority, and role family, and an XML-escaped semantic HTML `<description>` (`<p>` paragraphs with HTML-escaped listing text) containing location, disclosed salary, source attribution (`Source: ...`), stack, and summary. The channel `<title>`, `<description>`, `<link>`, and canonicalized `<atom:link rel="self">` reflect the active filters.

## Errors

```json
{
  "error": {
    "code": "INVALID_QUERY",
    "message": "One or more query parameters are invalid.",
    "details": ["limit must be an integer between 1 and 100"]
  }
}
```

| Status | Code |
| --- | --- |
| `400` | `INVALID_QUERY` |
| `404` | `JOB_NOT_FOUND` |

## Caching and CORS

Successful responses use `Cache-Control: public, s-maxage=3600, stale-while-revalidate=86400` and the same policy on `Vercel-CDN-Cache-Control`, so the shared CDN keeps a copy for one hour and may serve it stale for a day while it refreshes. The feed is updated once per day. Errors use `Cache-Control: no-store` and `Vercel-CDN-Cache-Control: no-store`. Cross-origin `GET` and `OPTIONS` requests are allowed with `Access-Control-Allow-Origin: *`.
