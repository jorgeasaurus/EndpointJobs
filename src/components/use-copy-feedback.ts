import { useEffect, useState } from "react";

const feedbackMs = 1800;

/** Copies text and reports the result for a moment. The report belongs to `subject`, so a new subject starts idle. */
export function useCopyFeedback(subject: string) {
  const [feedback, setFeedback] = useState<{ status: "copied" | "error"; subject: string } | null>(null);

  useEffect(() => {
    if (!feedback) return undefined;
    const timer = window.setTimeout(() => setFeedback(null), feedbackMs);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback({ status: "copied", subject });
    } catch {
      setFeedback({ status: "error", subject });
    }
  }

  const status = feedback?.subject === subject ? feedback.status : ("idle" as const);
  return { copy, status };
}
