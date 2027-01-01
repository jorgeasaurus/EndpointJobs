import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";

const root = fileURLToPath(new URL("../../", import.meta.url));
const updatedAt = "2026-11-05T18:08:32.170Z";

/** Runs the real script against a local Blob API and site. `feedPath` is where the store says the feed is. */
async function publish(fileText: string, feedPath = "/jobs/feed.json") {
  const directory = await mkdtemp(join(tmpdir(), "publish-feed-"));
  const outputPath = join(directory, "output");
  const requests: string[] = [];
  let origin = "";
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const { pathname, searchParams } = new URL(request.url ?? "", origin);
    const stored = searchParams.get("pathname");
    const body = Buffer.concat(chunks).toString("utf8");
    requests.push([request.method, stored ?? pathname, stored === "jobs/feed.json" ? "" : body].join(" ").trim());
    if (request.method === "PUT") {
      const path = stored === "jobs/feed.json" ? feedPath : `/${stored}`;
      response.end(JSON.stringify({ url: `${origin}${path}`, downloadUrl: "", pathname: stored }));
    } else {
      response.end(pathname === "/jobs/version" ? updatedAt : fileText);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  origin = `http://127.0.0.1:${address.port}`;

  try {
    await mkdir(join(directory, "src/data"), { recursive: true });
    await writeFile(join(directory, "src/data/jobs.json"), fileText);
    const child = spawn(
      join(root, "node_modules/.bin/tsx"),
      ["--tsconfig", join(root, "tsconfig.json"), join(root, "scripts/publish-jobs-feed.ts")],
      {
        cwd: directory,
        env: {
          NODE_ENV: "test",
          PATH: process.env.PATH,
          BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_store_fixture",
          VERCEL_BLOB_API_URL: `${origin}/api`,
          VERCEL_BLOB_RETRIES: "0",
          REVALIDATE_SECRET: "fixture",
          REVALIDATE_URL: `${origin}/revalidate`,
          GITHUB_OUTPUT: outputPath
        }
      }
    );
    const [exitCode] = await once(child, "close");
    return { exitCode, requests, output: await readFile(outputPath, "utf8").catch(() => "") };
  } finally {
    server.close();
    await rm(directory, { recursive: true, force: true });
  }
}

const dated = (value: string) => JSON.stringify({ updatedAt: value, source: { name: "a", url: "u" }, jobs: [] });

test("a dated feed is published with its version pointer", async () => {
  for (const value of [updatedAt, "2026-11-05T18:08:32+00:00", "2026-11-05"]) {
    const { exitCode, requests, output } = await publish(dated(value));
    assert.equal(exitCode, 0);
    assert.equal(output, "published=true\n", value);
    assert.deepEqual(requests, [
      "PUT jobs/feed.json",
      `PUT jobs/version ${value}`,
      "GET /jobs/version",
      "GET /jobs/feed.json",
      `POST /revalidate ${JSON.stringify({ updatedAt: value })}`
    ], value);
  }
});

test("a feed without a readable date is still published, without a version pointer", async () => {
  for (const fileText of ['{"jobs":[]}', '{"updatedAt":" ","jobs":[]}', "[]"]) {
    const { exitCode, requests, output } = await publish(fileText);
    assert.equal(exitCode, 0, fileText);
    assert.equal(output, "published=true\n", fileText);
    assert.deepEqual(requests, ["PUT jobs/feed.json", "POST /revalidate {}"], fileText);
  }
});

test("a file that is not JSON stops the step before anything is sent", async () => {
  assert.deepEqual(await publish('{"updatedAt":'), { exitCode: 1, requests: [], output: "" });
});

// The refresh replaces src/data/jobs.json, so loading that file as code would let a bad one stop its own repair.
test("the refresh scripts start whatever the committed feed holds", async () => {
  const { metafile } = await esbuild.build({
    absWorkingDir: root,
    entryPoints: ["load-retention-snapshot", "refresh-jobs", "publish-jobs-feed"].map((name) => `scripts/${name}.ts`),
    bundle: true,
    format: "esm",
    metafile: true,
    outdir: "unused",
    packages: "external",
    platform: "node",
    write: false
  });
  const loaded = Object.keys(metafile.inputs);
  assert.ok(loaded.includes("src/lib/feed-snapshot.ts"));
  assert.equal(loaded.includes("src/data/jobs.json"), false);
});

test("a feed stored at another path has no version pointer", async () => {
  const { exitCode, requests } = await publish(dated(updatedAt), "/custom.json");
  assert.equal(exitCode, 0);
  assert.deepEqual(requests, [
    "PUT jobs/feed.json",
    "GET /custom.json",
    `POST /revalidate ${JSON.stringify({ updatedAt })}`
  ]);
});
