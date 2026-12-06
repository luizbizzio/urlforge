import { decodeArithmeticWithResolver, encodeArithmeticWithResolver } from "../src/codec.js";
import { COMPACT_FRAGMENT_MARKERS, EXPANDED_FRAGMENT_MARKERS, SAFE_FRAGMENT_ALPHABET, decodeRadixInteger, encodeRadixInteger } from "../src/output-encoding.js";
import { SUFFIX_END, suffixSymbolAt } from "../src/suffix-context.js";
import { suffixModelForHistory } from "../src/suffix-codec.js";
import { isShareableCompact } from "../src/compact-fragment.js";
import { INTEGER_HISTORY_START, INTEGER_URL_PREFIXES, integerHistoryWith, profileDistribution, selectIntegerPrefix } from "../src/integer-url-model.js";

const ALPHABET = SAFE_FRAGMENT_ALPHABET + "." + COMPACT_FRAGMENT_MARKERS;
const OLD_WIRE = ALPHABET + EXPANDED_FRAGMENT_MARKERS;
const OLD_FALLBACK = OLD_WIRE.replace(/[&:]/g, "");
const RADIX = BigInt(ALPHABET.length);
const OFFSET = 33;
const INITIAL_HISTORY = INTEGER_HISTORY_START;
const updateHistory = integerHistoryWith;
const PREFIXES = INTEGER_URL_PREFIXES;
const ROUTE_COUNT = BigInt(PREFIXES.length - 2);
const POWER = Array.from({ length: 802 }, (_, index) => RADIX ** BigInt(index));
const MAX_URL_CHARACTERS = 512;
const rankedModels = new Map();
const endFreeModels = new WeakMap();
const selectProfile = selectIntegerPrefix;

function rankModel(base, ranked) {
  if (!ranked) {
    if (base.starts.length === SUFFIX_END) return base;
    if (!endFreeModels.has(base)) endFreeModels.set(base, { ...base, total: base.starts[SUFFIX_END] });
    return endFreeModels.get(base);
  }
  if (rankedModels.has(base)) return rankedModels.get(base);
  const symbols = Array.from({ length: SUFFIX_END }, (_, symbol) => symbol)
    .sort((a, b) => base.frequencies[b] - base.frequencies[a] || a - b);
  const cumulative = new Uint16Array(SUFFIX_END), starts = new Uint16Array(SUFFIX_END);
  let total = 0;
  for (const [i, symbol] of symbols.entries()) {
    starts[symbol] = total;
    cumulative[i] = total;
    total += base.frequencies[symbol];
  }
  const model = { starts, frequencies: base.frequencies, total,
    symbolAt(scaled) { return symbols[suffixSymbolAt.call({ starts: cumulative }, scaled)]; }
  };
  if (rankedModels.size === 256) rankedModels.delete(rankedModels.keys().next().value);
  rankedModels.set(base, model);
  return model;
}

function profileState(state, profile) {
  if (profile < 2) return (state << 2n) | BigInt(profile << 1);
  return ((state * ROUTE_COUNT + BigInt(profile - 2)) << 1n) | 1n;
}

function unprofile(packed) {
  if ((packed & 1n) === 0n) return { state: packed >> 2n, profile: Number((packed >> 1n) & 1n) };
  const value = packed >> 1n;
  return { state: value / ROUTE_COUNT, profile: 2 + Number(value % ROUTE_COUNT) };
}

function ansPush(state, symbol, model) {
  const frequency = BigInt(model.frequencies[symbol]);
  return (state / frequency) * BigInt(model.total) + state % frequency + BigInt(model.starts[symbol]) + 1n;
}

function ansPop(state, model) {
  const previous = state - 1n;
  const total = BigInt(model.total);
  const slot = Number(previous % total);
  const symbol = model.symbolAt(slot);
  return { symbol, state: (previous / total) * BigInt(model.frequencies[symbol]) + BigInt(slot - model.starts[symbol]) };
}

function arithmeticResolver(makeModel) {
  let history = INITIAL_HISTORY;
  return symbol => {
    if (symbol < SUFFIX_END) history = updateHistory(history, symbol + OFFSET);
    return makeModel(history);
  };
}

export function createShortStateCodec({ method = "ans", ranked = false, backward = false, model: makeModel = suffixModelForHistory,
  frameStart = "", frameEnd = ";", weighted = null, accept = () => true, directionTag = null } = {}) {
  const modelAt = history => rankModel(makeModel(history), ranked);
  const ascii = /^[\x21-\x7e]*$/;
  const wrap = (state, profile) => weighted ? ansPush(state, profile, weighted) : profileState(state, profile);
  const unwrap = packed => {
    if (!weighted) return unprofile(packed);
    const { state, symbol } = ansPop(packed, weighted);
    return { state, profile: symbol };
  };

  function encode(url, limit) {
    const digits = Math.min(800, limit - frameStart.length - frameEnd.length);
    if (digits < 1 || url.href.length > MAX_URL_CHARACTERS) return null;
    const profile = selectProfile(url);
    let tail = url.href.slice(PREFIXES[profile].length);
    if (!ascii.test(tail)) return null;
    if (backward) tail = [...tail].reverse().join("");
    const maxRank = directionTag === null ? POWER[digits] : POWER[digits] >> 1n;
    const maxState = weighted ? (maxRank / BigInt(weighted.total) + 1n) * BigInt(weighted.frequencies[profile])
      : profile < 2 ? maxRank >> 2n : (maxRank >> 1n) / ROUTE_COUNT;
    let state = 0n;
    if (method === "arithmetic") {
      const symbols = Array.from(tail, char => char.charCodeAt(0) - OFFSET);
      symbols.push(SUFFIX_END);
      const bits = encodeArithmeticWithResolver(symbols, arithmeticResolver(makeModel), maxState.toString(2).length);
      if (!bits) return null;
      state = BigInt("0b1" + bits.join(""));
    } else {
      const contexts = new Uint32Array(tail.length);
      let history = INITIAL_HISTORY;
      for (let i = 0; i < tail.length; i++) {
        contexts[i] = history;
        history = updateHistory(history, tail.charCodeAt(i));
      }
      for (let i = tail.length - 1; i >= 0; i--) {
        state = ansPush(state, tail.charCodeAt(i) - OFFSET, modelAt(contexts[i]));
        if (state > maxState) return null;
      }
    }
    const number = wrap(state, profile);
    if (number >= maxRank) return null;
    const packed = directionTag === null ? number : (number << 1n) | BigInt(directionTag);
    const payload = frameStart + encodeRadixInteger(packed, ALPHABET) + frameEnd;
    return accept(payload) ? payload : null;
  }

  function decode(payload) {
    if (!payload.startsWith(frameStart) || !payload.endsWith(frameEnd) || payload.length > 804 || !accept(payload)) throw new Error("Invalid integer frame");
    const body = payload.slice(frameStart.length, -frameEnd.length);
    if (!body || (body[0] === ALPHABET[0] && body.length > 1)) throw new Error("Invalid integer payload");
    let number = decodeRadixInteger(body, ALPHABET);
    if (directionTag !== null) {
      if (Number(number & 1n) !== directionTag) throw new Error("Wrong URL model direction");
      number >>= 1n;
    }
    let { state, profile } = unwrap(number);
    const prefix = PREFIXES[profile];
    if (!prefix) throw new Error("Invalid URL profile");
    const cap = MAX_URL_CHARACTERS - prefix.length;
    let tail;
    if (method === "arithmetic") {
      if (!state) throw new Error("Missing arithmetic bits");
      const bits = Uint8Array.from(state.toString(2).slice(1), Number);
      const bytes = decodeArithmeticWithResolver(bits, cap + 1, arithmeticResolver(makeModel), SUFFIX_END);
      tail = String.fromCharCode(...bytes.map(symbol => symbol + OFFSET));
    } else {
      tail = "";
      let history = INITIAL_HISTORY;
      while (state) {
        if (tail.length >= cap) throw new Error("URL exceeds the decoded length limit");
        const next = ansPop(state, modelAt(history));
        state = next.state;
        const code = next.symbol + OFFSET;
        tail += String.fromCharCode(code);
        history = updateHistory(history, code);
      }
    }
    const href = prefix + (backward ? [...tail].reverse().join("") : tail);
    const parsed = new URL(href);
    if (parsed.href !== href || !["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw new Error("Integer frame does not contain a valid serialized URL");
    }
    return href;
  }
  return { encode, decode };
}

export const directionInPayload = payload => ALPHABET.indexOf(payload.at(-2)) & 1;

export function isUnusedFallback(payload) {
  if (typeof payload !== "string" || payload.length < 3 || payload.length > 804 || !/^A[A-Za-z0-9_~.!$*+,/;=?@-]+=$/.test(payload)) return false;
  if (payload[1] === "A") return true;
  const rank = decodeRadixInteger(payload.slice(1, -1), OLD_FALLBACK);
  // The old decoder rejects its alternate alphabet when the primary spelling
  // was already shareable. This leaves an unused set of A...= fragments.
  return isShareableCompact("A" + encodeRadixInteger(rank, OLD_WIRE) + "+");
}

export function createProfileModel(urls) {
  const weights = PREFIXES.map(() => 0);
  for (const href of urls) weights[selectProfile(new URL(href))]++;
  const frequencies = weights.map(weight => 1 + Math.round(32 * Math.sqrt(weight)));
  return profileDistribution(frequencies);
}

export function stripProfile(url) {
  const profile = selectProfile(url);
  return url.href.slice(PREFIXES[profile].length);
}
