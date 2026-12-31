"use client";

import { useRecordJobView, useSavedJob } from "@/components/job-board/use-account-board";
import { SaveButton } from "@/components/save-button";

export function JobAccountActions({ jobId }: { jobId: string }) {
  useRecordJobView(jobId);
  const { saved, signedIn, toggle } = useSavedJob(jobId);
  return signedIn ? <SaveButton isSaved={saved} onClick={() => void toggle()} /> : null;
}
