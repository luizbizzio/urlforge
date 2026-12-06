import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { createHash } from "node:crypto";
import { publicUrls } from "../src/suffix-datasets.js";
import { createCompressionResult as encodeIntegrated } from "../src/web/url-service.js";
import { resolvePayloadFragment as decodeIntegrated } from "../src/web/redirect.js";
import { compress, decompress } from "../vendor/ha.mr/docs/compress.js";
import { outputAlphabetASCII } from "../vendor/ha.mr/docs/alphabets.js";
import { withBenchmarkBaseline } from "./benchmark-baseline.js";
import { createQueryCodec, splitQuery } from "../src/structured-query.js";
import { trainStructuredQuery } from "./query-structured-training.js";

const BASE = "https://uf.do/#";
const sha = value => createHash("sha256").update(value).digest("hex");

async function compare({ rows, baseline, parent, model, names }) {
  const load = (root, path) => import(pathToFileURL(resolve(root, path)).href);
  const [{ createCompressionResult: encodeMain }, { resolvePayloadFragment: decodeMain },
    { createCompressionResult: encodeParent }, { resolvePayloadFragment: decodeParent }] = await Promise.all([
    load(baseline, "src/web/url-service.js"), load(baseline, "src/web/redirect.js"),
    load(parent, "src/web/url-service.js"), load(parent, "src/web/redirect.js")
  ]);
  const strategies = { literal: { specialized: false, references: false, useValues: false }, wide: { references: false, useValues: false },
    full: {}, tiny: { model: model.tiny }, flag: { conditionalFlag: true }, transition: { transitions: true },
    joined: { transitions: true, conditionalFlag: true }, joined78: { transitions: true, conditionalFlag: true, base78: true },
    hybrid: { transitions: true, conditionalFlag: true, hybridAlphabet: true } };
  const codecs = Object.fromEntries(names.map(name => [name, createQueryCodec({ model: model.full, ...strategies[name] })]));
  const groups = {};
  const sampleLinks = [];
  const expandedIntegerLinks = [];
  for (const [group, href] of rows) {
    const url = new URL(href);
    const main = encodeMain(href, BASE);
    const current = encodeParent(href, BASE);
    const integrated = names.includes("hybrid") ? encodeIntegrated(href, BASE) : null;
    if (integrated) {
      assert.equal(decodeIntegrated(new URL(main.shortUrl).hash).destination, href);
      assert.equal(decodeIntegrated(new URL(current.shortUrl).hash).destination, href);
      assert.equal(decodeIntegrated(new URL(integrated.shortUrl).hash).destination, href);
      assert.ok(integrated.shortUrl.length <= current.shortUrl.length);
    }
    const query = Boolean(splitQuery(href));
    const totals = groups[group] ??= { count: 0, queries: 0, original: 0, main: 0, parent: 0, integrated: 0, integratedWins: 0,
      expandedInteger: 0, queryMain: 0, queryParent: 0,
      hamrCount: 0, hamrChars: 0, parentComparable: 0, mainComparable: 0, candidates: {} };
    totals.count++;
    totals.queries += Number(query);
    totals.original += href.length;
    totals.main += main.shortUrl.length;
    totals.parent += current.shortUrl.length;
    if (integrated) {
      totals.integrated += integrated.shortUrl.length;
      totals.integratedWins += Number(integrated.shortUrl.length < current.shortUrl.length);
      if (integrated.selectedRepresentation === "integerUrl" && /[:&]/.test(integrated.payload)) {
        totals.expandedInteger++;
        const preview = decodeIntegrated("#:" + integrated.payload);
        assert.equal(preview.destination, href);
        assert.equal(preview.askBeforeOpening, true);
        expandedIntegerLinks.push(integrated.shortUrl);
      }
    }
    if (query) { totals.queryMain += main.shortUrl.length; totals.queryParent += current.shortUrl.length; }
    let hamr = null;
    try {
      const link = new URL(BASE + compress(href, outputAlphabetASCII));
      if (new URL(decompress(link.hash.slice(1), outputAlphabetASCII)).href === href) hamr = link.href.length;
    } catch { /* The reference is compared only where exact. */ }
    if (hamr !== null) {
      totals.hamrCount++;
      totals.hamrChars += hamr;
      totals.parentComparable += current.shortUrl.length;
      totals.mainComparable += main.shortUrl.length;
    }
    for (const name of names) {
      const stats = totals.candidates[name] ??= { improveMain: 0, savedMainSolo: 0, improveParent: 0, savedParent: 0,
        savedParentComparable: 0, encodeMs: 0, decodeMs: 0, maximum: 0 };
      if (!query) continue;
      const codec = codecs[name];
      const start = performance.now();
      const payload = codec.encode(url, Math.max(main.payload.length, current.payload.length) - 1);
      stats.encodeMs += performance.now() - start;
      if (name === "hybrid") {
        const expected = Math.min(current.payload.length, payload?.length ?? Infinity);
        assert.ok(integrated.payload.length <= expected);
      }
      if (!payload) continue;
      const link = new URL(BASE + payload);
      assert.equal(link.href, BASE + payload);
      const decodeStart = performance.now();
      assert.equal(codec.decode(link.hash.slice(1)), href);
      stats.decodeMs += performance.now() - decodeStart;
      for (const decode of [decodeMain, decodeParent]) {
        const result = decode(link.hash);
        if (result.ok) assert.equal(result.destination, href);
      }
      const againstMain = Math.max(0, main.shortUrl.length - link.href.length);
      const againstParent = Math.max(0, current.shortUrl.length - link.href.length);
      stats.savedMainSolo += againstMain;
      stats.improveMain += Number(againstMain > 0);
      stats.savedParent += againstParent;
      stats.improveParent += Number(againstParent > 0);
      if (hamr !== null) stats.savedParentComparable += againstParent;
      stats.maximum = Math.max(stats.maximum, againstParent);
      if (againstParent && name === names.at(-1)) sampleLinks.push(link.href);
    }
  }
  return { groups, sampleLinks, expandedIntegerLinks };
}

function sum(results) {
  const result = {};
  for (const stats of results) for (const [key, value] of Object.entries(stats)) {
    result[key] = typeof value === "number" ? (key === "maximum" ? Math.max(result[key] ?? 0, value) : (result[key] ?? 0) + value)
      : sum([result[key] ?? {}, value]);
  }
  return result;
}

if (isMainThread) {
  const [phase = "validate", selection = "literal,wide,full,tiny", source = "../url-atomic-corpus.json", parent = "../urlforge-atomic"] = process.argv.slice(2);
  const { sets } = JSON.parse(readFileSync(source));
  const training = Object.values(sets.train).flat();
  const rows = Object.entries(sets[phase]).flatMap(([group, urls]) => urls.map(url => [group, url]));
  if (phase === "confirmTest") {
    const previous = new Set(Object.values(sets).flatMap(groups => Object.values(groups).flat()));
    const hosts = new Set(training.map(href => new URL(href).hostname));
    for (const group of ["kasztp", "userbait"]) {
      const list = readFileSync(`../${group}.txt`);
      console.log(group, sha(list));
      for (const url of publicUrls(list.toString("utf8"))) {
        if (url.href.length > 8192 || !url.search || previous.has(url.href) || hosts.has(url.hostname)) continue;
        previous.add(url.href);
        rows.push([group, url.href]);
      }
    }
  }
  const model = { full: trainStructuredQuery(training), tiny: trainStructuredQuery(training, 24) };
  const batches = Array.from({ length: 6 }, () => []);
  rows.forEach((row, i) => batches[i % batches.length].push(row));
  const report = await withBenchmarkBaseline("origin/main", async ({ root: baseline, commit }) => {
    const outcomes = await Promise.allSettled(batches.map(rows => new Promise((ok, fail) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { rows, baseline, parent, model, names: selection.split(",") } });
      worker.on("message", ok);
      worker.on("error", fail);
      worker.on("exit", code => { if (code) fail(new Error(`Worker exited with ${code}`)); });
    })));
    const failed = outcomes.find(outcome => outcome.status === "rejected");
    if (failed) throw failed.reason;
    const groups = sum(outcomes.map(outcome => outcome.value.groups));
    const links = outcomes.flatMap(outcome => outcome.value.sampleLinks);
    if (links.length) writeFileSync(`../url-query-${phase}-links.txt`, links.join("\n") + "\n");
    const expanded = outcomes.flatMap(outcome => outcome.value.expandedIntegerLinks);
    if (expanded.length) writeFileSync(`../url-query-${phase}-integer78-links.txt`, expanded.join("\n") + "\n");
    return { commit, phase, groups, total: sum(Object.values(groups)) };
  });
  writeFileSync(`../url-query-${phase}.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ commit: report.commit, total: report.total }, null, 2));
} else parentPort.postMessage(await compare(workerData));
