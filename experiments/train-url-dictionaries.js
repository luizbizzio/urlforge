import { readFileSync, writeFileSync } from "node:fs";

const [source = "../url-experiment-corpus.json", reportPath = "../url-experiment-models.json", modelPath] = process.argv.slice(2);
const { sets } = JSON.parse(readFileSync(source, "utf8"));
const counts = new Map(), phrases = new Map();
const vocabulary = new Map();
const increment = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);

for (const href of Object.values(sets.train).flat()) {
  const url = new URL(href);
  increment(counts, url.origin + "/");
  const directories = url.pathname.split("/").slice(1, -1);
  let prefix = url.origin + "/";
  for (const directory of directories.slice(0, 3)) {
    if (!/^[a-zA-Z0-9_~-]{1,28}$/.test(directory) || /^\d+$/.test(directory)) break;
    prefix += directory + "/";
    if (prefix.length > 86) break;
    increment(counts, prefix);
  }
  // Only short recurring tokens from public host names, paths and parameter
  // names contribute to the DEFLATE dictionary. Values and fragments don't.
  const keys = [...url.searchParams.keys()].join(" ");
  for (const token of new Set((url.host + url.pathname + " " + keys).match(/[A-Za-z][A-Za-z0-9_.-]{3,30}/g) ?? [])) {
    increment(phrases, token.toLowerCase());
  }
  const words = (url.hostname + url.pathname + " " + keys).match(/[A-Za-z][A-Za-z0-9]{3,30}/g) ?? [];
  const runs = url.pathname.match(/[A-Za-z]{3,20}[-_][A-Za-z]{3,20}(?:[-_][A-Za-z]{3,20})?/g) ?? [];
  for (const word of new Set([...words, ...runs])) increment(vocabulary, word);
}

const covered = ["https://en.wikipedia.org/wiki/", "https://en.m.wikipedia.org/wiki/", "https://github.com/",
  "https://www.youtube.com/watch?v=", "https://www.google.com/search?q=", "https://developer.mozilla.org/",
  "https://www.nytimes.com/", "https://www.bbc.com/", "https://www.amazon.com/"];
const ranked = [...counts].filter(([prefix, count]) => count >= 8 && !covered.includes(prefix));
const routes = [];
while (routes.length < 128 && ranked.length) {
  let bestIndex = -1, bestScore = 0;
  for (const [index, [prefix, count]] of ranked.entries()) {
    const already = covered.reduce((longest, route) => prefix.startsWith(route) ? Math.max(longest, route.length) : longest, 8);
    const score = Math.max(0, prefix.length - already) * count;
    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  }
  if (bestIndex < 0) break;
  const [[prefix]] = ranked.splice(bestIndex, 1);
  routes.push(prefix);
  covered.push(prefix);
}

const dictionary = [...phrases].filter(([, count]) => count >= 8)
  .sort(([wordA, countA], [wordB, countB]) => wordA.length * countA - wordB.length * countB || wordA.localeCompare(wordB))
  .map(([word]) => word).join("/").slice(-4096);
const words = [...vocabulary].filter(([word, count]) => count >= 8 && word.length >= 5)
  .sort(([a, x], [b, y]) => (b.length - 4) * y - (a.length - 4) * x || a.localeCompare(b)).slice(0, 768);
writeFileSync(reportPath, JSON.stringify({ routes, dictionary, words }));
if (modelPath) {
  const entries = values => values.map(value => JSON.stringify(value)).join(",\n    ");
  writeFileSync(modelPath, `{\n  "routes": [\n    ${entries(routes)}\n  ],\n  "words": [\n    ${entries(words)}\n  ]\n}\n`);
}
console.log({ routes: routes.length, dictionaryBytes: dictionary.length, words: words.length });
