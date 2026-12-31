import { serpApiProvider } from "../job-refresh/providers/serpapi";
import { runProvider } from "./refresh-run";

/** What SerpAPI publishes for one Google Jobs row, or null when it drops the row. */
export async function publishSerpApiJob(row: object, query: string, fetchedAt: Date, country = "us") {
  const { jobs, error } = await runProvider(serpApiProvider, {
    fetchedAt,
    env: {
      SERPAPI_API_KEY: "audit",
      JOB_SERPAPI_COUNTRIES: country,
      JOB_SERPAPI_QUERIES: query,
      [`JOB_SERPAPI_${country.toUpperCase()}_QUERIES`]: undefined,
      [`JOB_SERPAPI_${country.toUpperCase()}_LOCATIONS`]: undefined,
      JOB_SERPAPI_MAX_PAGES: undefined,
      JOB_SERPAPI_MAX_SEARCHES_PER_RUN: undefined,
      JOB_SERPAPI_QUOTA_PREFLIGHT: undefined
    },
    respond: () => ({ jobs_results: [{ job_id: "audit", ...row }] })
  });
  if (error) throw new Error(error);
  return jobs[0] ?? null;
}
