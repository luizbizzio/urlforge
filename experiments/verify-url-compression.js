import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { createCompressionResult } from "../src/web/url-service.js";
import { resolvePayloadFragment } from "../src/web/redirect.js";
import { compress as compressHamr, decompress as decompressHamr } from "../vendor/ha.mr/docs/compress.js";
import { outputAlphabetASCII } from "../vendor/ha.mr/docs/alphabets.js";
import { withBenchmarkBaseline } from "./benchmark-baseline.js";

const BASE = "https://uf.do/#";
const DEFAULT_CORPUS = "../url-experiment-corpus.json";

const emptyStats = () => ({ count: 0, before: 0, after: 0, shorter: 0, unchanged: 0, longer: 0, routes: 0, words: 0, integer: 0, comparable: 0,
  hamr: 0, beforeComparable: 0, afterComparable: 0, winsHamr: 0, tiesHamr: 0 });

function exactHamrLength(href) {
  try {
    const short = new URL(BASE + compressHamr(href, outputAlphabetASCII));
    const decoded = new URL(decompressHamr(short.hash.slice(1), outputAlphabetASCII)).href;
    return decoded === href ? short.href.length : null;
  } catch {
    return null;
  }
}

async function verify(rows, baselineRoot, capture) {
  const load = path => import(pathToFileURL(resolve(baselineRoot, path)).href);
  const [{ createCompressionResult: oldEncode }, { resolvePayloadFragment: oldDecode }] = await Promise.all([
    load("src/web/url-service.js"), load("src/web/redirect.js")
  ]);
  const stats = {};
  const links = [];
  for (const [group, href] of rows) {
    const old = oldEncode(href, BASE);
    const current = createCompressionResult(href, BASE);
    const short = new URL(current.shortUrl);
    assert.equal(short.href, current.shortUrl);
    assert.equal(resolvePayloadFragment(new URL(old.shortUrl).hash).destination, href);
    assert.equal(resolvePayloadFragment(short.hash).destination, href);
    const entry = stats[group] ??= emptyStats();
    entry.count++;
    entry.before += old.shortUrl.length;
    entry.after += current.shortUrl.length;
    entry.shorter += Number(current.shortUrl.length < old.shortUrl.length);
    entry.unchanged += Number(current.shortUrl.length === old.shortUrl.length);
    entry.longer += Number(current.shortUrl.length > old.shortUrl.length);
    const hamr = exactHamrLength(href);
    if (hamr !== null) {
      entry.comparable++;
      entry.hamr += hamr;
      entry.beforeComparable += old.shortUrl.length;
      entry.afterComparable += current.shortUrl.length;
      entry.winsHamr += Number(current.shortUrl.length < hamr);
      entry.tiesHamr += Number(current.shortUrl.length === hamr);
    }
    const route = current.selectedRepresentation === "indexedRoute";
    const word = current.selectedRepresentation === "urlDictionary";
    const integer = current.selectedRepresentation === "integerUrl";
    if (route || word || integer) {
      const legacy = oldDecode(short.hash);
      if (integer && capture) links.push(short.href);
      if (legacy.ok) assert.equal(legacy.destination, href);
      assert.doesNotMatch(short.href, /[?!.,:*_~]+$/);
      const preview = resolvePayloadFragment("#:" + current.payload);
      assert.equal(preview.destination, href);
      assert.equal(preview.askBeforeOpening, true);
      entry.routes += Number(route);
      entry.words += Number(word);
      entry.integer += Number(integer);
    }
  }
  return { stats, links };
}

if (isMainThread) {
  const [baselineReference = "origin/main", corpus = DEFAULT_CORPUS, output = "../url-experiment-wire.json", phase = "test", linksOutput] = process.argv.slice(2);
  const { sets } = JSON.parse(readFileSync(corpus, "utf8"));
  const batches = Array.from({ length: Math.min(availableParallelism(), 6) }, () => []);
  let position = 0;
  for (const [group, urls] of Object.entries(sets[phase])) {
    for (const href of urls) batches[position++ % batches.length].push([group, href]);
  }
  const { baseline, samples } = await withBenchmarkBaseline(baselineReference, async ({ root: baselineRoot, commit, reference }) => {
    const outcomes = await Promise.allSettled(batches.map(rows => new Promise((complete, fail) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { rows, baselineRoot, capture: Boolean(linksOutput) } });
      worker.once("message", complete);
      worker.once("error", fail);
      worker.once("exit", code => { if (code) fail(new Error(`Worker exited with ${code}`)); });
    })));
    const failed = outcomes.find(outcome => outcome.status === "rejected");
    if (failed) throw failed.reason;
    return { baseline: { reference, commit }, samples: outcomes.map(outcome => outcome.value) };
  });
  const groups = {};
  const total = emptyStats();
  for (const sample of samples) {
    for (const [group, values] of Object.entries(sample.stats)) {
      const entry = groups[group] ??= emptyStats();
      for (const key of Object.keys(total)) {
        entry[key] += values[key];
        total[key] += values[key];
      }
    }
  }
  const result = JSON.stringify({ baseline, groups, total }, null, 2);
  writeFileSync(output, result);
  if (linksOutput) writeFileSync(linksOutput, samples.flatMap(sample => sample.links).join("\n") + "\n");
  console.log(result);
} else parentPort.postMessage(await verify(workerData.rows, workerData.baselineRoot, workerData.capture));
