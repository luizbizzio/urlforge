import { decodeOutput } from "./output-encoding.js";
import { SUFFIX_END, SUFFIX_HISTORY_START, suffixSymbolAt } from "./suffix-context.js";
import dictionary from "./url-dictionary-v1.json" with { type: "json" };

const START = SUFFIX_HISTORY_START.charCodeAt(0);
const SCALE = 4096;
export const INTEGER_HISTORY_START = (START << 14) | (START << 7) | START;
export const integerHistoryWith = (history, code) => ((history & 0x3fff) << 7) | code;

// The prefix order and the packed model are part of the integer-v1 format.
const ROUTES = [...new Set(["https://en.wikipedia.org/wiki/", "https://en.m.wikipedia.org/wiki/", "https://github.com/",
  "https://developer.mozilla.org/", "https://www.gov.uk/", "https://www.youtube.com/watch?v=", ...dictionary.routes])];
export const INTEGER_URL_PREFIXES = ["https://", "http://", ...ROUTES];

const byOrigin = new Map();
for (const [index, prefix] of ROUTES.entries()) {
  const { origin } = new URL(prefix);
  if (!byOrigin.has(origin)) byOrigin.set(origin, []);
  byOrigin.get(origin).push({ index: index + 2, prefix });
}
for (const entries of byOrigin.values()) entries.sort((a, b) => b.prefix.length - a.prefix.length);

export function selectIntegerPrefix(url) {
  return byOrigin.get(url.origin)?.find(({ prefix }) => url.href.startsWith(prefix))?.index ?? Number(url.protocol === "http:");
}

export function profileDistribution(frequencies) {
  let total = 0;
  const starts = frequencies.map(frequency => {
    const start = total;
    total += frequency;
    return start;
  });
  return { frequencies, starts, total, symbolAt: suffixSymbolAt };
}

export function contextDistribution(counts, backoff, sourceTotal) {
  const sum = counts.reduce((total, count) => total + count, 0);
  const total = sourceTotal ?? sum;
  const priorFor = symbol => backoff ? backoff.frequencies[symbol] / backoff.total : 1 / SUFFIX_END;
  const unknownMass = total - sum;
  let unknownPrior = 1;
  if (unknownMass) {
    for (let i = 0; i < SUFFIX_END; i++) if (counts[i]) unknownPrior -= priorFor(i);
  }
  const starts = new Uint16Array(SUFFIX_END), frequencies = new Uint16Array(SUFFIX_END);
  let cumulative = 0, at = 0;
  for (let i = 0; i < SUFFIX_END; i++) {
    const prior = priorFor(i);
    const omitted = counts[i] ? 0 : unknownMass * prior / unknownPrior;
    cumulative += (counts[i] + omitted + 20 * prior) / (total + 20);
    starts[i] = at;
    at = i === SUFFIX_END - 1 ? SCALE : i + 1 + Math.floor((SCALE - SUFFIX_END) * cumulative);
    frequencies[i] = at - starts[i];
  }
  return { starts, frequencies, total: SCALE, symbolAt: suffixSymbolAt };
}

export function resolveIntegerContexts(data) {
  const base = contextDistribution(data.global);
  const one = new Map(data.single.map(([key, counts, total]) => [key, contextDistribution(counts, base, total)]));
  const two = new Map(data.local.map(([key, counts, total]) => [key, contextDistribution(counts, one.get(key & 127) ?? base, total)]));
  return history => two.get(history & 0x3fff) ?? one.get(history & 127) ?? base;
}

export function loadIntegerModel(encoded) {
  const bytes = decodeOutput(encoded);
  let offset = 0;
  const read = () => {
    let value = 0, scale = 1;
    for (let i = 0; i < 5 && offset < bytes.length; i++) {
      const byte = bytes[offset++];
      value += (byte & 127) * scale;
      if (byte < 128) return value;
      scale *= 128;
    }
    throw new Error("Invalid integer URL model");
  };
  const counts = () => {
    const table = new Uint32Array(SUFFIX_END);
    const entries = read();
    let symbol = 0;
    for (let i = 0; i < entries; i++) {
      symbol += read();
      if (symbol >= SUFFIX_END) throw new Error("Invalid integer model symbol");
      table[symbol] = read();
    }
    return table;
  };
  const contexts = () => {
    const size = read();
    const entries = [];
    let key = 0;
    for (let i = 0; i < size; i++) {
      key += read();
      const total = read();
      entries.push([key, counts(), total]);
    }
    return entries;
  };
  const profiles = Array.from({ length: INTEGER_URL_PREFIXES.length }, read);
  const global = counts(), single = contexts(), local = contexts();
  if (offset !== bytes.length) throw new Error("Unexpected integer model data");
  return { profiles: profileDistribution(profiles), resolve: resolveIntegerContexts({ global, single, local }) };
}
