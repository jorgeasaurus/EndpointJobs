import { boardHomeRedirectKeys } from "@/lib/board-search-params";

/** Old job-board links lived on `/`. Filter and page queries now belong on `/board`. */
export function legacyHomeBoardRedirect(url: URL) {
  const hasBoardKey = [...url.searchParams.keys()].some((key) => boardHomeRedirectKeys.has(key));
  if (url.pathname !== "/" || !hasBoardKey) return null;
  const next = new URL(url.href);
  next.pathname = "/board";
  return next;
}
