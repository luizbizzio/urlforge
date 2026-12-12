// Build from sorted Algolia search_by_date dumps. Only aggregate counts,
// recurring hostnames and lowercase words are included in the exported model.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { publicUrls } from "../src/suffix-datasets.js";
import { encodeOutput } from "../src/output-encoding.js";
const HISTORY_START = 94 * ((128 ** 7 - 1) / 127);
const advance = (h, code) => h % 128 ** 6 * 128 + code;
const [dir, ada, size = 56000, direction = "reverse"] = process.argv.slice(2);
const urls = new Set();
const inc = (map, key) => map.set(key, 1 + (map.get(key) ?? 0));
const hosts = new Map(), terms = new Map();
for (const name of readdirSync(dir).filter(x => x.endsWith(".json")).sort()) {
  const { hits } = JSON.parse(readFileSync(join(dir, name), "utf8"));
  for (const url of publicUrls(hits.map(item => item.url).filter(Boolean).join("\n"))) {
    if (url.href.length > 512 || urls.has(url.href)) continue;
    urls.add(url.href);
    if (/^[a-z0-9.-]+$/.test(url.host)) inc(hosts, url.host);
    for (const word of new Set(url.pathname.match(/[a-z]{4,24}/g))) inc(terms, word);
  }
}
// Exclude the first 10,000 URLs in SHA-256 order for evaluation.
// Cap overrepresented hosts before combining with the independent stories.
if (ada) {
  const count = new Map();
  const dataset = publicUrls(readFileSync(ada, "utf8"))
    .map(u => [createHash("sha256").update(u.href).digest("hex"), u.href]).sort();
  for (const [, href] of dataset.slice(10000)) {
    const url = new URL(href);
    if (href.length > 512 || urls.has(href) || (count.get(url.hostname) ?? 0) >= 1000) continue;
    inc(count, url.hostname);
    urls.add(href);
    if (/^[a-z0-9.-]+$/.test(url.host)) inc(hosts, url.host);
    for (const word of new Set(url.pathname.match(/[a-z]{4,24}/g))) inc(terms, word);
  }
}
const frequent = (m, min, max) => [...m].filter(([,n]) => n >= min)
  .sort((a,b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0,max).map(([v]) => v);
if (process.env.DENSE_TRAIN_URLS) writeFileSync(process.env.DENSE_TRAIN_URLS, [...urls].join("\n"));
const known = frequent(hosts, 3, 4096);
const words = frequent(terms, 5, 7200);
// Static route prefixes: count distinct serialized destinations, discard
// query data and variable IDs. The corpus is the same as for the character model.
const routes = new Map();
for (const href of urls) {
  const u = new URL(href);
  if (!hosts.has(u.host)) continue;
  const path = u.pathname.split("/");
  let prefix = u.host + "/";
  for (const part of path.slice(1,-1).slice(0,4)) {
    if (!/^[a-zA-Z._~-]{1,28}$/.test(part)) break;
    prefix += part + "/";
    inc(routes,prefix);
  }
}
const paths = frequent(routes, 4, 2500);
const forward = direction === "forward";
const texts = [...urls].map(href => {
  const body = href.slice(href.indexOf("//") + 2);
  return forward ? [...body].reverse().join("") : body;
});
const rows = [];
// Two passes avoid allocating a counter array for every one-off context.
for (let depth = 0; depth <= 7; depth++) {
  const mod = 128 ** depth;
  const counts = new Map(), dist = new Map();
  for (const text of texts) {
    let history = HISTORY_START;
    for (let i = text.length - 1; i >= 0; i--) {
      inc(counts, history % mod);
      history = advance(history, text.charCodeAt(i));
    }
  }
  for (const [k, n] of counts) if (n >= (depth < 2 ? 1 : 9)) dist.set(k, new Uint32Array(94));
  counts.clear();
  for (const text of texts) {
    let history = HISTORY_START;
    for (let i = text.length - 1; i >= 0; i--) {
      const code = text.charCodeAt(i);
      const d = dist.get(history % mod);
      if (d) d[code - 33]++;
      history = advance(history, code);
    }
  }
  const parents = rows.at(-1);
  const items = new Map();
  for (const [key, d] of dist) {
    const total = d.reduce((a,b) => a+b, 0);
    const parent = parents?.get(key % (mod / 128));
    let gain = 0;
    for (let i = 0; i < d.length; i++) if (d[i] && parent) {
      gain += d[i] * Math.log2(d[i] * parent.total / (total * parent.d[i]));
    }
    const score = depth < 2 ? Infinity : gain / (3 + d.filter(n => n >= 2).length);
    items.set(key, {key, total, d, score});
  }
  rows.push(items);
}
const chosen = new Set(rows.flatMap(r => [...r.values()]).sort((a,b) => b.score - a.score).slice(0, +size));
const bytes = [];
function put(n) {
  while (n >= 128) { bytes.push(128 + n % 128); n = Math.floor(n / 128); }
  bytes.push(n);
}
for (const [depth, map] of rows.entries()) {
  const entries = [...map.values()].filter(r => chosen.has(r)).sort((a,b) => a.key-b.key);
  console.log(depth, entries.length);
  put(entries.length);
  let previous = 0;
  for (const {key, total, d} of entries) {
    put(key-previous); previous = key;
    put(total);
    const pairs = [...d.entries()].filter(([,n]) => n >= (depth < 2 ? 1 : 2));
    put(pairs.length);
    for (const [s,n] of pairs) { put(s); put(n); }
  }
}
console.log(urls.size, hosts.size, known.length, words.length, bytes.length, createHash("sha256").update([...urls].join("\n")).digest("hex"));
const data = encodeOutput(Uint8Array.from(bytes));
writeFileSync(new URL(forward ? "../src/forward-v1.json" : "../src/dense-v1.json", import.meta.url),
  JSON.stringify(forward ? { data } : { hosts: known, paths, words, data }) + "\n");
