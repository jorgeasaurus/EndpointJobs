import type { MouseEvent } from "react";

/** Runs `action` on a plain click and leaves modified clicks (new tab, download) to the browser. */
export function onPlainClick(action: () => void) {
  return (event: MouseEvent<HTMLAnchorElement>) => {
    const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    if (event.defaultPrevented || event.button !== 0 || modified) return;
    event.preventDefault();
    action();
  };
}
