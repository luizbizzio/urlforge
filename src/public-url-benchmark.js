import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { publicUrls } from "./suffix-datasets.js";
import { INPUT_URL_MAX_BYTES } from "./web/config.js";

const BASE = "https://uf.do/#";
const SAMPLE_SIZE = 30_000;
const hash = input => createHash("sha256").update(input).digest("hex");

function sampleDataset(path, seen, limit) {
  const unique = [];
  for (const url of publicUrls(readFileSync(path, "utf8"))) {
    if (Buffer.byteLength(url.href) > INPUT_URL_MAX_BYTES || seen.has(url.href)) continue;
    unique.push({ url: url.href, rank: hash(url.href) });
  }
  return unique.sort((a, b) => a.rank.localeCompare(b.rank)).slice(0, limit).map(({ url }) => url);
}

function measureWorker(baselineRoot, rows) {
  return new Promise((complete, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { baselineRoot, rows } });
    worker.once("message", complete);
    worker.once("error", reject);
    worker.once("exit", code => {
      if (code) reject(new Error(`Benchmark worker exited with code ${code}`));
    });
  });
}

async function loadApp(root) {
  const { createCompressionResult } = await import(pathToFileURL(resolve(root, "src/web/url-service.js")));
  const { resolvePayloadFragment } = await import(pathToFileURL(resolve(root, "src/web/redirect.js")));
  return { createCompressionResult, resolvePayloadFragment };
}

function checkRoundTrip(app, shortUrl, url, index) {
  const browserUrl = new URL(shortUrl);
  const decoded = app.resolvePayloadFragment(browserUrl.hash);
  if (browserUrl.href !== shortUrl || !decoded.ok || decoded.destination !== url) {
    throw new Error(`Link failed to round-trip at sample row ${index + 1}`);
  }
}

if (isMainThread) {
  const [baselinePath, ...files] = process.argv.slice(2);
  if (!baselinePath || !files.length) {
    throw new Error("Usage: npm run benchmark:public -- BASELINE_CHECKOUT URL_LIST [URL_LIST ...]");
  }
  const baselineRoot = resolve(baselinePath);
  const seen = new Set(), rows = [];
  for (const [source, path] of files.entries()) {
    for (const url of sampleDataset(path, seen, files.length === 1 ? 2 * SAMPLE_SIZE : SAMPLE_SIZE)) {
      seen.add(url);
      rows.push({ source, url, index: rows.length });
    }
  }
  if (rows.length < 50_000) throw new Error(`At least 50,000 distinct HTTP(S) URLs are required, got ${rows.length}`);

  const workers = Math.min(8, availableParallelism());
  const batches = Array.from({ length: workers }, () => []);
  for (const row of rows) batches[row.index % workers].push(row);
  const started = performance.now();
  const results = (await Promise.all(batches.map(batch => measureWorker(baselineRoot, batch)))).flat();
  const stats = files.map(path => ({ dataset: basename(path), count: 0, shorter: 0, same: 0, longer: 0,
    beforeCharacters: 0, afterCharacters: 0, maxSaved: 0, winningRepresentations: {} }));
  for (const { source, before, after, representation } of results) {
    const group = stats[source], saved = before - after;
    group.count++;
    group.beforeCharacters += before;
    group.afterCharacters += after;
    group.maxSaved = Math.max(group.maxSaved, saved);
    if (saved > 0) {
      group.shorter++;
      group.winningRepresentations[representation] = (group.winningRepresentations[representation] ?? 0) + 1;
    } else if (saved === 0) group.same++;
    else group.longer++;
  }
  console.log(JSON.stringify({ prefix: BASE, fingerprint: hash(JSON.stringify(rows.map(({ source, url }) => ({ source, url })))),
    urlCount: results.length, exactRoundTrips: results.length, legacyLinksDecoded: results.length,
    elapsedSeconds: (performance.now() - started) / 1000, datasets: stats }, null, 2));
  if (stats.some(group => group.longer)) process.exitCode = 1;
} else {
  const currentRoot = fileURLToPath(new URL("..", import.meta.url));
  const [baseline, current] = await Promise.all([loadApp(workerData.baselineRoot), loadApp(currentRoot)]);
  parentPort.postMessage(workerData.rows.map(({ source, url, index }) => {
    const before = baseline.createCompressionResult(url, BASE);
    const after = current.createCompressionResult(url, BASE);
    checkRoundTrip(baseline, before.shortUrl, url, index);
    checkRoundTrip(current, before.shortUrl, url, index);
    checkRoundTrip(current, after.shortUrl, url, index);
    return { source, before: before.shortUrl.length, after: after.shortUrl.length, representation: after.selectedRepresentation };
  }));
}
