"use client";

import { Check, Copy } from "lucide-react";

import { ScrollRegion } from "@/components/scroll-region";
import { useCopyFeedback } from "@/components/use-copy-feedback";

// Adapted from Beautiful UI's Code Block primitive.
// https://www.beautifului.dev/#code-block
export function ApiCodeBlock({ code, language, title }: { code: string; language: string; title: string }) {
  const { copy, status } = useCopyFeedback(code);
  const feedback = {
    idle: { Icon: Copy, button: "Copy", announcement: "" },
    copied: { Icon: Check, button: "Copied", announcement: `Copied ${title} to clipboard` },
    error: { Icon: Copy, button: "Copy failed", announcement: `Could not copy ${title}` }
  }[status];

  return (
    <figure className="api-code-block">
      <figcaption>
        <span>{title}</span>
        <span className="api-code-language">{language}</span>
        <button aria-label={`Copy ${title}`} type="button" onClick={() => void copy(code)}>
          <feedback.Icon size={15} aria-hidden="true" />
          {feedback.button}
        </button>
      </figcaption>
      <ScrollRegion as="pre" label={`${title} code`}><code>{code}</code></ScrollRegion>
      <span className="sr-only" aria-live="polite">{feedback.announcement}</span>
    </figure>
  );
}
