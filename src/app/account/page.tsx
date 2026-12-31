import type { Metadata } from "next";
import Link from "next/link";

import { accountClient, listSavedJobs } from "@/lib/account/store";
import feedData from "@/data/jobs.json";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import { getJobPath, rssFeedAlternates, unlisted } from "@/app/site-metadata";
import { SitePage } from "@/app/site-page";

import { AccountActionButton, DeleteAccountForm } from "./account-actions";
import "./account.css";

export const metadata: Metadata = {
  title: "Account",
  description: "Export your Endpoint Jobs data, clear view history, or delete your account.",
  alternates: { canonical: "/account", types: rssFeedAlternates() },
  robots: unlisted
};

export default async function AccountPage() {
  const session = await loadAccount();

  return (
    <SitePage
      className="site-frame job-detail-frame"
      topbarUpdatedAt={feedData.updatedAt}
      updatedAt={feedData.updatedAt}
    >
      <article className="account-page">
        <header>
          <h1>Account</h1>
          {session ? (
            <p>Signed in as {session.email}. Saved jobs, filters, and view history stay on this account.</p>
          ) : (
            <p>Sign in from the header to save jobs, keep filters, and manage this account.</p>
          )}
        </header>

        {session ? (
          <>
            <SavedJobs saved={session.saved} />

            <section className="account-section" aria-labelledby="export-heading">
              <h2 id="export-heading">Export</h2>
              <p>Download your profile, saved filters, saved jobs, and view history.</p>
              <AccountActionButton action="export" />
            </section>

            <section className="account-section" aria-labelledby="views-heading">
              <h2 id="views-heading">View history</h2>
              <p>{session.viewCount === 1 ? "1 viewed role." : `${session.viewCount} viewed roles.`}</p>
              <AccountActionButton action="clear-views" />
            </section>

            <section className="account-section" aria-labelledby="delete-heading">
              <h2 id="delete-heading">Delete account</h2>
              <p>This removes the profile, saved filters, saved jobs, and view history.</p>
              <DeleteAccountForm />
            </section>
          </>
        ) : null}

        <p>
          <Link href="/privacy">Privacy policy</Link>
        </p>
      </article>
    </SitePage>
  );
}

function SavedJobs({ saved }: { saved: Awaited<ReturnType<typeof listSavedJobs>> }) {
  return (
    <section className="account-section" aria-labelledby="saved-jobs-heading">
      <h2 id="saved-jobs-heading">Saved jobs</h2>
      {saved.length === 0 ? <p>No saved jobs yet. Use Save on a role to keep it here.</p> : null}
      <ul>
        {saved.map((job) => (
          <li className="saved-job" key={job.jobId}>
            <Link href={getJobPath(job.jobId)}>
              {job.snapshot.title}
              {job.snapshot.company ? ` · ${job.snapshot.company}` : ""}
            </Link>
            {job.snapshot.location ? <span>{job.snapshot.location}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

async function loadAccount() {
  if (!isSupabaseConfigured()) return null;
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  const [saved, views] = await Promise.all([
    listSavedJobs(accountClient(supabase), data.user.id),
    supabase.from("job_views").select("job_id", { count: "exact", head: true }).eq("user_id", data.user.id)
  ]);
  return {
    email: data.user.email ?? "Signed in",
    saved,
    viewCount: views.count ?? 0
  };
}
