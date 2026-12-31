import type { Job, JobsFeed } from "@/types/job";

import {
  formatDescriptionAsHtml,
  inferAddressCountry,
  isRichResultEligible,
  jobPostingAddress,
  normalizeEmploymentType,
  remoteApplicantCountries
} from "@/lib/rich-result-schema";
import { jobPostingBaseSalary } from "@/lib/shown-salary";
import {
  getJobUrl,
  repositoryUrl,
  siteDescription,
  siteKeywords,
  siteName,
  siteUrl
} from "./site-metadata";

const websiteNode = {
  "@type": "WebSite",
  "@id": `${siteUrl}/#website`,
  name: siteName,
  url: siteUrl,
  description: siteDescription,
  inLanguage: "en-US",
  keywords: siteKeywords.join(", "),
  publisher: { "@id": `${siteUrl}/#publisher` },
  potentialAction: {
    "@type": "SearchAction",
    target: `${siteUrl}/board?q={search_term_string}`,
    "query-input": "required name=search_term_string"
  }
};

const organizationNode = {
  "@type": "Organization",
  "@id": `${siteUrl}/#publisher`,
  name: siteName,
  url: siteUrl,
  sameAs: [repositoryUrl]
};

const applicationNode = {
  // A browser job board is a WebApplication. SoftwareApplication is the parent
  // type, and some consumers only match that name, so both are emitted.
  "@type": ["WebApplication", "SoftwareApplication"],
  "@id": `${siteUrl}/#app`,
  name: siteName,
  url: siteUrl,
  description: siteDescription,
  applicationCategory: "BusinessApplication",
  operatingSystem: "Any",
  browserRequirements: "Requires JavaScript for filtering and map interactions",
  isPartOf: { "@id": `${siteUrl}/#website` }
};

const siteBreadcrumbs = breadcrumbs(`${siteUrl}/`);

function breadcrumbs(pageUrl: string, ...crumbs: { name: string; item: string }[]) {
  return {
    "@type": "BreadcrumbList",
    "@id": `${pageUrl}#breadcrumbs`,
    itemListElement: [{ name: siteName, item: siteUrl }, ...crumbs].map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      ...crumb
    }))
  };
}

export function getLandingJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [websiteNode, organizationNode, applicationNode, siteBreadcrumbs]
  };
}

export function getHomeJsonLd(feed: JobsFeed) {
  const topListings = feed.jobs.slice(0, 20).map((job, index) => {
    const url = getJobUrl(job.id);
    const name = `${job.title} at ${job.company}`;
    return {
      "@type": "ListItem",
      position: index + 1,
      url,
      name,
      item: { "@type": "Thing", name, description: job.summary, url, sameAs: job.applyUrl ?? job.sourceUrl }
    };
  });

  return {
    "@context": "https://schema.org",
    "@graph": [
      websiteNode,
      organizationNode,
      {
        "@type": "CollectionPage",
        "@id": `${siteUrl}/board#listings`,
        name: "Endpoint Engineering job listings",
        url: `${siteUrl}/board`,
        description: siteDescription,
        inLanguage: "en-US",
        dateModified: feed.updatedAt,
        keywords: siteKeywords.join(", "),
        isPartOf: { "@id": websiteNode["@id"] },
        about: [
          "Endpoint Engineering",
          "macOS",
          "Windows",
          "Mobile Device Management",
          "Unified Endpoint Management",
          "Client Platform Engineering"
        ],
        mainEntity: {
          "@type": "ItemList",
          name: "Current endpoint engineering opportunities",
          numberOfItems: feed.jobs.length,
          itemListElement: topListings
        }
      },
      applicationNode,
      siteBreadcrumbs
    ]
  };
}

export function getJobJsonLd(job: Job) {
  const jobUrl = getJobUrl(job.id);
  const addressCountry = remoteApplicantCountries(job)[0] ?? inferAddressCountry(job);
  const posting = addressCountry && isRichResultEligible(job) ? [getJobPostingJsonLd(job, jobUrl, addressCountry)] : [];
  return {
    "@context": "https://schema.org",
    "@graph": [...posting, breadcrumbs(jobUrl, { name: `${job.title} at ${job.company}`, item: jobUrl })]
  };
}

const countryDisplayNames = new Intl.DisplayNames(["en"], { type: "region" });

function getJobPostingJsonLd(job: Job, jobUrl: string, addressCountry: string) {
  const applicantCountries = remoteApplicantCountries(job);
  // With two countries, "$" could be either one's dollar.
  const baseSalary = applicantCountries.length > 1 ? undefined : jobPostingBaseSalary(job, addressCountry);

  return {
    "@type": "JobPosting",
    "@id": `${jobUrl}#job-posting`,
    url: jobUrl,
    title: job.title,
    description: formatDescriptionAsHtml(job.description ?? job.summary),
    identifier: { "@type": "PropertyValue", name: job.company, value: job.id },
    datePosted: job.postedAt,
    ...(job.expiresAt ? { validThrough: job.expiresAt } : {}),
    employmentType: normalizeEmploymentType(job.employmentType),
    directApply: false,
    hiringOrganization: { "@type": "Organization", name: job.company },
    ...(applicantCountries.length > 0
      ? {
          jobLocationType: "TELECOMMUTE",
          applicantLocationRequirements: applicantCountries.map((code) => ({
            "@type": "Country",
            name: countryDisplayNames.of(code) ?? code
          }))
        }
      : {
          jobLocation: {
            "@type": "Place",
            address: jobPostingAddress(job.location, addressCountry, job.mapLocation?.label)
          }
        }),
    ...(baseSalary ? { baseSalary } : {})
  };
}

type JsonLdValue = string | number | boolean | null | undefined | JsonLdValue[] | { [key: string]: JsonLdValue };

export function serializeJsonLd(value: JsonLdValue) {
  return JSON.stringify(value ?? null).replace(/</g, "\\u003c");
}
