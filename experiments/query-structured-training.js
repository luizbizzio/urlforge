import { splitQuery } from "../src/structured-query.js";

const CATEGORICAL = new Set(["lang", "language", "locale", "hl", "sort", "order", "format", "output", "view", "tab",
  "variant", "type", "utm_source", "utm_medium", "source", "share", "platform", "country", "mode", "device"]);
const increment = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
const byFrequency = (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1);

export function trainStructuredQuery(urls, keyLimit = 96) {
  const keys = new Map(), values = new Map();
  const parsed = [];
  let total = 0;
  for (const href of urls) {
    if (href.length > 512) continue;
    const query = splitQuery(href);
    if (!query) continue;
    parsed.push(query.fields);
    for (const [key, value] of query.fields) {
      total++;
      if (!/^[A-Za-z0-9_.-]{1,28}$/.test(key)) continue;
      increment(keys, key);
      // Only categorical values of public, explicitly allowed keys enter the model.
      if (CATEGORICAL.has(key) && /^[A-Za-z][A-Za-z_-]{1,23}$/.test(value ?? "")) {
        if (!values.has(key)) values.set(key, new Map());
        increment(values.get(key), value);
      }
    }
  }
  const vocabulary = [...keys].filter(([, count]) => count >= 5).sort(byFrequency).slice(0, keyLimit);
  const indexes = new Map(vocabulary.map(([key], i) => [key, i + 1]));
  const transitions = new Map(), presence = new Map();
  for (const fields of parsed) {
    let previous = -1;
    for (const [key, value] of fields) {
      const current = indexes.get(key) ?? 0;
      if (!transitions.has(previous)) transitions.set(previous, new Map());
      increment(transitions.get(previous), current);
      if (!presence.has(current)) presence.set(current, [0, 0]);
      presence.get(current)[Number(value !== null)]++;
      previous = current;
    }
  }
  const lookup = {};
  for (const [key] of vocabulary) {
    const common = [...(values.get(key) ?? [])].filter(([, count]) => count >= 8).sort(byFrequency).slice(0, 16);
    if (common.length) lookup[key] = common;
  }
  const context = [...transitions].map(([previous, next]) => [previous, [...next].filter(([, count]) => count >= 5)
    .sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 6)]).filter(([, entries]) => entries.length);
  return { unknownKeys: total - vocabulary.reduce((n, [, count]) => n + count, 0), keys: vocabulary, values: lookup,
    context, presence: [...presence].filter(([, counts]) => counts[0] + counts[1] >= 12) };
}
