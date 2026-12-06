import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { compress as compressHamr, decompress as decompressHamr } from "../vendor/ha.mr/docs/compress.js";
import { outputAlphabetASCII } from "../vendor/ha.mr/docs/alphabets.js";
import { createProfileModel, createShortStateCodec, directionInPayload, isUnusedFallback } from "./short-state-codec.js";
import { pruneShortModel, resolveShortModel, trainShortModel } from "./short-state-model.js";
import { SUFFIX_END, suffixSymbolAt } from "../src/suffix-context.js";
import { withBenchmarkBaseline } from "./benchmark-baseline.js";

const BASE = "https://uf.do/#";

function addArithmeticEnd(resolve, endFrequency) {
  const found = new WeakMap();
  return history => {
    const source = resolve(history);
    if (!found.has(source)) {
      const starts = new Uint16Array(SUFFIX_END + 1), frequencies = new Uint16Array(SUFFIX_END + 1);
      starts.set(source.starts);
      frequencies.set(source.frequencies);
      starts[SUFFIX_END] = source.total;
      frequencies[SUFFIX_END] = endFrequency;
      found.set(source, { starts, frequencies, total: source.total + endFrequency, symbolAt: suffixSymbolAt });
    }
    return found.get(source);
  };
}

async function compare(rows, training, names, trained, baselineRoot) {
  const load = path => import(pathToFileURL(resolve(baselineRoot, path)).href);
  const [{ createCompressionResult }, { resolvePayloadFragment }] = await Promise.all([
    load("src/web/url-service.js"), load("src/web/redirect.js")
  ]);
  const prior = createProfileModel(training);
  const unused = { frameStart: "A", frameEnd: "=", accept: isUnusedFallback };
  const codecs = {
    arithmetic: createShortStateCodec({ method: "arithmetic" }),
    ans: createShortStateCodec(),
    ranked: createShortStateCodec({ ranked: true }),
    metadata: createShortStateCodec({ weighted: prior }),
    robust: createShortStateCodec({ frameStart: "AA", frameEnd: "=" }),
    robustMetadata: createShortStateCodec({ weighted: prior, frameStart: "AA", frameEnd: "=" }),
    guardedArith: createShortStateCodec({ ...unused, weighted: prior, method: "arithmetic" }),
    guardedAns: createShortStateCodec({ ...unused, weighted: prior }),
    balanced: createShortStateCodec({ weighted: prior, frameStart: "(", frameEnd: ")" }),
  };
  if (trained) {
    codecs.trainedForward = createShortStateCodec({ ...unused, weighted: prior, model: resolveShortModel(trained.forward) });
    codecs.trainedBackward = createShortStateCodec({ ...unused, weighted: prior, model: resolveShortModel(trained.backward), backward: true });
    codecs.trainedBackSmall = createShortStateCodec({ ...unused, weighted: prior, model: resolveShortModel({ ...trained.backward, local: trained.backward.local.slice(0, 192) }), backward: true });
    codecs.trainedBackoff = createShortStateCodec({ ...unused, weighted: prior, model: resolveShortModel(trained.backoff), backward: true });
    codecs.trainedBackoffSmall = createShortStateCodec({ ...unused, weighted: prior, model: resolveShortModel({ ...trained.backoff, local: trained.backoff.local.slice(0, 192) }), backward: true });
    for (const size of [8, 12, 16, 24]) {
      codecs[`trainedSparse${size}`] = createShortStateCodec({ ...unused, weighted: prior, backward: true,
        model: resolveShortModel(pruneShortModel(trained.backoff, size)) });
    }
    const sparseBackward = resolveShortModel(pruneShortModel(trained.backoff, 16));
    codecs.trainedSparse16Arithmetic = createShortStateCodec({ ...unused, weighted: prior, backward: true, method: "arithmetic",
      model: addArithmeticEnd(sparseBackward, 96) });
    codecs.trainedSparse16Forward = createShortStateCodec({ ...unused, weighted: prior,
      model: resolveShortModel(pruneShortModel(trained.backoffForward, 16)) });
    codecs.trainedSparse16Shareable = createShortStateCodec({ ...unused, weighted: prior, backward: true, model: sparseBackward,
      accept: payload => !payload.includes("??") && !payload.includes("..") && isUnusedFallback(payload) });
    const forward = createShortStateCodec({ ...unused, weighted: prior, model: resolveShortModel(trained.forward), directionTag: 0 });
    const backward = createShortStateCodec({ ...unused, weighted: prior, model: resolveShortModel(trained.backward), backward: true, directionTag: 1 });
    codecs.trainedDual = {
      encode(url, limit) {
        const one = forward.encode(url, limit);
        return backward.encode(url, one ? one.length - 1 : limit) ?? one;
      },
      decode(payload) { return (directionInPayload(payload) ? backward : forward).decode(payload); }
    };
  }
  const result = {};
  for (const [group, href] of rows) {
    const url = new URL(href);
    let start = performance.now();
    const baseline = createCompressionResult(href, BASE);
    const baseEncodeMs = performance.now() - start;
    start = performance.now();
    assert.equal(resolvePayloadFragment(new URL(baseline.shortUrl).hash).destination, href);
    const baseDecodeMs = performance.now() - start;
    let hamr = null;
    try {
      const short = new URL(BASE + compressHamr(href, outputAlphabetASCII));
      if (new URL(decompressHamr(short.hash.slice(1), outputAlphabetASCII)).href === href) hamr = short.href.length;
    } catch { /* The reference is only compared on exact cases. */ }
    const stats = result[group] ??= { count: 0, original: 0, baseline: 0, hamrCount: 0, hamr: 0, baselineComparable: 0,
      baseEncodeMs: 0, baseDecodeMs: 0, candidates: {} };
    stats.count++;
    stats.original += href.length;
    stats.baseline += baseline.shortUrl.length;
    stats.baseEncodeMs += baseEncodeMs;
    stats.baseDecodeMs += baseDecodeMs;
    if (hamr !== null) {
      stats.hamrCount++;
      stats.hamr += hamr;
      stats.baselineComparable += baseline.shortUrl.length;
    }
    for (const name of names) {
      const codec = codecs[name];
      const row = stats.candidates[name] ??= { wins: 0, saved: 0, savedComparable: 0, beatsHamr: 0, encodeMs: 0, decodeMs: 0 };
      start = performance.now();
      const payload = codec.encode(url, baseline.payload.length - 1);
      row.encodeMs += performance.now() - start;
      const saved = payload ? baseline.payload.length - payload.length : 0;
      if (hamr !== null) {
        row.savedComparable += saved;
        row.beatsHamr += Number(baseline.shortUrl.length - saved < hamr);
      }
      if (!payload) continue;
      assert.ok(saved > 0);
      assert.equal(new URL(BASE + payload).href, BASE + payload);
      start = performance.now();
      assert.equal(codec.decode(payload), href);
      row.decodeMs += performance.now() - start;
      row.wins++;
      row.saved += saved;
    }
  }
  return result;
}

function combine(values) {
  const result = {};
  for (const value of values) {
    for (const [key, entry] of Object.entries(value)) {
      result[key] = typeof entry === "number" ? (result[key] ?? 0) + entry : combine([result[key] ?? {}, entry]);
    }
  }
  return result;
}

if (isMainThread) {
  const [phase = "validate", selection = "arithmetic,ans,ranked,metadata,robust,robustMetadata", corpus = "../url-atomic-corpus.json",
    baselineReference = "origin/main"] = process.argv.slice(2);
  const { sets } = JSON.parse(readFileSync(corpus, "utf8"));
  const names = selection.split(",");
  const batches = Array.from({ length: Math.min(availableParallelism(), 6) }, () => []);
  Object.entries(sets[phase]).flatMap(([group, urls]) => urls.map(url => [group, url])).forEach((row, i) => batches[i % batches.length].push(row));
  const training = Object.values(sets.train).flat();
  const trained = names.some(name => name.startsWith("trained")) ? {
    forward: trainShortModel(training, false), backward: trainShortModel(training, true),
    backoff: trainShortModel(training, true, 384, true), backoffForward: trainShortModel(training, false, 384, true)
  } : null;
  const report = await withBenchmarkBaseline(baselineReference, async ({ root: baselineRoot, commit, reference }) => {
    const outcomes = await Promise.allSettled(batches.map(rows => new Promise((complete, fail) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { rows, training, names, trained, baselineRoot } });
      worker.once("message", complete);
      worker.once("error", fail);
      worker.once("exit", code => { if (code) fail(new Error(`Worker exited with ${code}`)); });
    })));
    const failed = outcomes.find(outcome => outcome.status === "rejected");
    if (failed) throw failed.reason;
    const groups = combine(outcomes.map(outcome => outcome.value));
    return { phase, baseline: { reference, commit }, groups, total: combine(Object.values(groups)) };
  });
  writeFileSync(`../url-atomic-${phase}.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ baseline: report.baseline, total: report.total }, null, 2));
} else parentPort.postMessage(await compare(workerData.rows, workerData.training, workerData.names, workerData.trained, workerData.baselineRoot));
