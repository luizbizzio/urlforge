import { SUFFIX_END } from "../src/suffix-context.js";
import { INTEGER_HISTORY_START, contextDistribution, integerHistoryWith, resolveIntegerContexts } from "../src/integer-url-model.js";
import { stripProfile } from "./short-state-codec.js";

const OFFSET = 33;
const distribution = contextDistribution;

export function trainShortModel(urls, backward, capacity = 384, useBackoff = false) {
  const global = new Uint32Array(SUFFIX_END);
  const counts = new Map();
  for (const href of urls) {
    let tail = stripProfile(new URL(href));
    if (!/^[\x21-\x7e]*$/.test(tail) || href.length > 512) continue;
    if (backward) tail = [...tail].reverse().join("");
    let context = INTEGER_HISTORY_START;
    for (let i = 0; i < tail.length; i++) {
      const code = tail.charCodeAt(i);
      const key = context & 0x3fff;
      if (!counts.has(key)) counts.set(key, new Uint32Array(SUFFIX_END));
      counts.get(key)[code - OFFSET]++;
      global[code - OFFSET]++;
      context = integerHistoryWith(context, code);
    }
  }
  const base = distribution(global);
  const singleCounts = new Map();
  if (useBackoff) {
    for (const [key, table] of counts) {
      const last = key & 127;
      if (!singleCounts.has(last)) singleCounts.set(last, new Uint32Array(SUFFIX_END));
      const one = singleCounts.get(last);
      for (let i = 0; i < table.length; i++) one[i] += table[i];
    }
  }
  const oneByKey = new Map([...singleCounts].map(([key, table]) => [key, distribution(table, base)]));
  const cost = model => Array.from(model.frequencies, frequency => Math.log2(model.total / frequency));
  const baseCosts = cost(base);
  const oneCosts = new Map([...oneByKey].map(([key, table]) => [key, cost(table)]));
  const selected = [];
  for (const [key, table] of counts) {
    const parentKey = key & 127;
    const model = distribution(table, oneByKey.get(parentKey) ?? base);
    const localCosts = cost(model);
    const lowerCosts = oneCosts.get(parentKey) ?? baseCosts;
    const gain = table.reduce((sum, count, symbol) => sum + count * (lowerCosts[symbol] - localCosts[symbol]), 0);
    if (gain > 30) selected.push({ key, table, gain });
  }
  selected.sort((a, b) => b.gain - a.gain || a.key - b.key);
  return { global, single: [...singleCounts], local: selected.slice(0, capacity).map(({ key, table }) => [key, table]) };
}

export const resolveShortModel = resolveIntegerContexts;

export function pruneShortModel(data, limit) {
  function prune(entries) {
    return entries.map(([key, table]) => {
      const total = table.reduce((sum, count) => sum + count, 0);
      const kept = new Uint32Array(table.length);
      const sorted = Array.from(table.entries()).sort(([a, x], [b, y]) => y - x || a - b);
      for (const [symbol, count] of sorted.slice(0, limit)) kept[symbol] = count;
      return [key, kept, total];
    });
  }
  return { global: data.global, single: prune(data.single), local: prune(data.local) };
}
