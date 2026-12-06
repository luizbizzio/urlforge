import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { publicUrls } from "../src/suffix-datasets.js";

const directory = resolve(process.argv[2] ?? "..");
const output = resolve(directory, process.argv[3] ?? "url-experiment-corpus.json");
const files = {
  top: ["top100.txt"],
  wikipedia: ["wikipedia_100k.txt"],
  mdn: ["mdn-en-us.xml.gz", "mdn-pt-br.xml.gz", "mdn-ja.xml.gz"],
  govuk: ["govuk-1.xml", "govuk-2.xml"],
  hackerNews: [new URL("../test/fixtures/hacker-news-2026-11-23.txt", import.meta.url)]
};
const hash = data => createHash("sha256").update(data).digest("hex");
const fingerprints = {};
const sets = { train: {}, validate: {}, test: {}, freshTest: {}, confirmTest: {} };
const seen = new Set();
const hostHoldout = new Set(["developer.mozilla.org", "www.gov.uk"]);

function read(source) {
  const name = source instanceof URL ? source.pathname.split("/").at(-1) : source;
  const data = readFileSync(source instanceof URL ? source : resolve(directory, source));
  fingerprints[name] = hash(data);
  const xml = name.endsWith(".gz") ? gunzipSync(data).toString("utf8") : data.toString("utf8");
  if (!/\.xml(?:\.gz)?$/.test(name)) return xml;
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url.replaceAll("&amp;", "&")).join("\n");
}

// Reserve the independent sources first so that an identical destination cannot
// enter training through the Ada crawl. Keep whole hostname groups out of
// training for a separate transfer sample from the general crawl.
for (const name of ["mdn", "govuk", "hackerNews", "top", "wikipedia"]) {
  const urls = publicUrls(files[name].map(read).join("\n"));
  const ranked = [];
  for (const url of urls) {
    if (url.href.length > 8192 || seen.has(url.href)) continue;
    if ((name === "top" || name === "wikipedia") && hostHoldout.has(url.hostname)) continue;
    seen.add(url.href);
    ranked.push({ url: url.href, rank: hash(url.href), host: url.hostname });
  }
  ranked.sort((a, b) => a.rank.localeCompare(b.rank));
  if (name !== "top" && name !== "wikipedia") {
    sets.test[name] = ranked.slice(0, 5000).map(row => row.url);
    sets.freshTest[name] = ranked.slice(5000, 10000).map(row => row.url);
    sets.confirmTest[name] = ranked.slice(10000, 15000).map(row => row.url);
    continue;
  }
  if (name === "top") {
    const holdout = ranked.filter(row => parseInt(hash(row.host).slice(0, 8), 16) % 8 === 0);
    sets.test.topUnseenHosts = holdout.slice(0, 5000).map(row => row.url);
    sets.freshTest.topUnseenHosts = holdout.slice(5000, 10000).map(row => row.url);
    sets.confirmTest.topUnseenHosts = holdout.slice(10000, 15000).map(row => row.url);
  }
  const allowed = name === "top" ? ranked.filter(row => parseInt(hash(row.host).slice(0, 8), 16) % 8 !== 0) : ranked;
  for (const [phase, start, end] of [["train", 0, 24000], ["validate", 24000, 30000], ["test", 30000, 50000]]) {
    sets[phase][name] = allowed.slice(start, end).map(row => row.url);
  }
  sets.freshTest[name] = allowed.slice(50000, 65000).map(row => row.url);
  sets.confirmTest[name] = allowed.slice(65000, 80000).map(row => row.url);
}

const used = new Set(Object.values(sets).flatMap(groups => Object.values(groups).flat()));
const trainingHosts = new Set(Object.values(sets.train).flat().map(url => new URL(url).hostname));
for (const [name, source] of [["nhs", "nhs-content.xml"], ["python", "python-sitemap.xml"]]) {
  const rows = publicUrls(read(source)).filter(url => url.href.length <= 8192 && !used.has(url.href) && !trainingHosts.has(url.hostname));
  sets.confirmTest[name] = rows.map(url => url.href).sort((a, b) => a.localeCompare(b));
  for (const url of rows) used.add(url.href);
}

writeFileSync(output, JSON.stringify({ fingerprints, sets }));
console.log(JSON.stringify({ fingerprints, counts: Object.fromEntries(Object.entries(sets).map(([phase, groups]) => [phase,
  Object.fromEntries(Object.entries(groups).map(([name, urls]) => [name, urls.length]))])) }, null, 2));
