import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { withBenchmarkBaseline } from "./benchmark-baseline.js";

const [reference = "origin/main", samplePath, mode = "auto"] = process.argv.slice(2);
const baseline = await withBenchmarkBaseline(reference, measure);
console.log(JSON.stringify(baseline));

async function measure({ root, commit, reference }) {
  const base = "https://uf.do/#";
  const rows = JSON.parse(readFileSync(samplePath, "utf8"));
  const load = path => import(pathToFileURL(resolve(root, path)).href);

  let encode, decode;
  if (mode === "hamr-native") {
    const [{ compress, decompress }, { outputAlphabetASCII }] = await Promise.all([
      load("vendor/ha.mr/docs/compress.js"), load("vendor/ha.mr/docs/alphabets.js")
    ]);
    encode = url => base + compress(url, outputAlphabetASCII);
    decode = short => new URL(decompress(new URL(short).hash.slice(1), outputAlphabetASCII)).href;
  } else {
    const [{ createCompressionResult }, { resolvePayloadFragment }] = await Promise.all([
      load("src/web/url-service.js"), load("src/web/redirect.js")
    ]);
    encode = url => createCompressionResult(url, base).shortUrl;
    decode = short => resolvePayloadFragment(new URL(short).hash).destination;
  }

  const links = rows.map(url => {
    const link = encode(url);
    assert.equal(decode(link), url);
    return link;
  });
  global.gc?.();
  const warmed = process.memoryUsage();
  const encodeTimes = [], decodeTimes = [];
  for (let round = 0; round < 7; round++) {
    for (let i = 0; i < rows.length; i++) {
      let start = performance.now();
      encode(rows[i]);
      encodeTimes.push(performance.now() - start);
      start = performance.now();
      decode(links[i]);
      decodeTimes.push(performance.now() - start);
    }
  }
  const percentile = (values, p) => values.toSorted((a, b) => a - b)[Math.ceil(values.length * p) - 1];
  return { reference, commit, node: process.version, mode, count: rows.length, samples: encodeTimes.length,
    encodeP50Ms: percentile(encodeTimes, 0.50), encodeP95Ms: percentile(encodeTimes, 0.95),
    decodeP50Ms: percentile(decodeTimes, 0.50), decodeP95Ms: percentile(decodeTimes, 0.95),
    warmRssKiB: warmed.rss / 1024, warmHeapKiB: warmed.heapUsed / 1024, peakRssKiB: process.resourceUsage().maxRSS };
}
