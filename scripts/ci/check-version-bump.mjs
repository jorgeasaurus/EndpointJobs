// Fails a pull request whose package.json version is not greater than the base branch's.
// Usage: node scripts/ci/check-version-bump.mjs <base-ref>   (for example origin/main)
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export function compareVersions(a, b) {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    const delta = (left[index] ?? 0) - (right[index] ?? 0);
    if (delta !== 0) return Math.sign(delta);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const baseRef = process.argv[2];
  if (!baseRef) {
    console.error("usage: check-version-bump.mjs <base-ref>");
    process.exit(2);
  }
  const head = JSON.parse(readFileSync("package.json", "utf8")).version;
  const base = JSON.parse(execFileSync("git", ["show", `${baseRef}:package.json`], { encoding: "utf8" })).version;
  if (compareVersions(head, base) <= 0) {
    console.error(`package.json version ${head} must be greater than ${baseRef} (${base}). Run: npm version patch --no-git-tag-version`);
    process.exit(1);
  }
  console.log(`version ${base} -> ${head}`);
}
