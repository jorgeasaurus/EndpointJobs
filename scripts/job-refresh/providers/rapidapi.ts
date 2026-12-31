import type { Workplace } from "../../../src/types/job";
import { normalizeSearchText } from "../shared";

const workplaceWords: ReadonlyArray<readonly [string, Workplace]> = [
  ["remote", "Remote"],
  ["hybrid", "Hybrid"],
  ["on-site", "On-site"],
  ["onsite", "On-site"]
];

export function workplaceMentionedIn(parts: Array<string | undefined>) {
  const text = normalizeSearchText(parts.join(" "));
  return workplaceWords.find(([word]) => text.includes(word))?.[1];
}

export function rapidApiHeaders(host: string, apiKey: string) {
  return { "content-type": "application/json", "x-rapidapi-host": host, "x-rapidapi-key": apiKey };
}
