import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { summarize } from "../job-refresh/shared";
import { jobsApiQueryContract } from "../../src/lib/jobs-api-contract";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");

function files(directory: string, pattern: RegExp): string[] {
  return readdirSync(join(root, directory)).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(join(root, path)).isDirectory()) return files(path, pattern);
    return pattern.test(name) ? [path] : [];
  });
}

function defaultProviderIds() {
  const body = read("scripts/refresh-jobs.ts").match(/const defaultProviders[^=]*= \[([\s\S]*?)\n\];/)?.[1];
  assert.ok(body, "defaultProviders not found in scripts/refresh-jobs.ts");
  const ids = [...body.matchAll(/"([a-z0-9]+)"/g)].map((match) => match[1]);
  assert.ok(ids.length > 0, "defaultProviders is empty");
  return ids;
}

function listAfter(text: string, marker: string) {
  const list = text.match(new RegExp(`${marker}[:=]\\s*([a-z0-9,]+)`))?.[1];
  assert.ok(list, `${marker} list not found`);
  return list.split(",");
}

test("backdrop-filter is always preceded by its -webkit- fallback", () => {
  for (const file of files("src", /\.css$/)) {
    const lines = read(file).split("\n").map((line) => line.trim());
    lines.forEach((line, index) => {
      if (!line.startsWith("backdrop-filter:")) return;
      assert.ok(
        lines[index - 1]?.startsWith("-webkit-backdrop-filter:"),
        `${file}:${index + 1} put -webkit-backdrop-filter on the line before backdrop-filter`
      );
    });
  }
});

test("workflow shell: values are static", () => {
  for (const file of files(".github/workflows", /\.ya?ml$/)) {
    read(file).split("\n").forEach((line, index) => {
      assert.equal(/^\s*shell:.*\$\{\{/.test(line), false, `${file}:${index + 1} GitHub Actions does not expand expressions in shell:`);
    });
  }
});

test("repository links in the app point at main", () => {
  for (const file of files("src", /\.(tsx?|css)$/)) {
    for (const match of read(file).matchAll(/EndpointJobs\/(?:blob|tree)\/([^/"'`\s]+)/g)) {
      assert.equal(match[1], "main", `${file} links to branch ${match[1]}`);
    }
  }
});

test("custom elements that mutate themselves are not rendered as JSX", () => {
  for (const file of files("src", /\.tsx$/)) {
    assert.equal(/<appreciate-button[\s>/]/.test(read(file)), false, `${file} must create <appreciate-button> after hydration`);
  }
});

test("long summaries are cut on a word boundary", () => {
  const words = Array.from({ length: 80 }, (_, index) => `endpoint${index}`);
  const summary = summarize(words.join(" "));
  assert.ok(summary.endsWith("..."));
  assert.ok(summary.length <= 260);
  assert.ok(words.includes(summary.slice(0, -3).split(" ").at(-1) ?? ""), "last word is truncated");
});

test("scheduled refresh runs every default provider", () => {
  const scheduled = new Set(listAfter(read(".github/workflows/refresh-jobs.yml"), "JOB_PROVIDERS"));
  for (const id of defaultProviderIds()) assert.ok(scheduled.has(id), `refresh-jobs.yml JOB_PROVIDERS is missing default provider ${id}`);
});

test("README JOB_PROVIDERS example includes every default provider", () => {
  const documented = new Set(listAfter(read("README.md"), "JOB_PROVIDERS"));
  for (const id of defaultProviderIds()) assert.ok(documented.has(id), `README JOB_PROVIDERS is missing default provider ${id}`);
});

test("docs/api.md parameter table lists exactly the API contract's parameters", () => {
  const section = read("docs/api.md").split("| Parameter | Values |")[1]?.split("\n\n")[0] ?? "";
  const documented = [...section.matchAll(/^\| `([A-Za-z]+)` \|/gm)].map((match) => match[1]);
  assert.deepEqual(documented.sort(), Object.keys(jobsApiQueryContract).sort());
});

test("package-lock.json carries the package.json version", () => {
  const version = JSON.parse(read("package.json")).version;
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[""].version, version);
});
