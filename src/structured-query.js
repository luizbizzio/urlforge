import { COMPACT_FRAGMENT_MARKERS, SAFE_FRAGMENT_ALPHABET, decodeRadixInteger, encodeRadixInteger } from "./output-encoding.js";
import { INTEGER_HISTORY_START, integerHistoryWith, profileDistribution } from "./integer-url-model.js";
import { decodeIntegerUrlRank, encodeIntegerUrlRank, popIntegerSymbol, pushIntegerSymbol as push, resolveIntegerUrlContext } from "./integer-url-codec.js";

const ALPHABET = SAFE_FRAGMENT_ALPHABET + "." + COMPACT_FRAGMENT_MARKERS;
const RADIX = BigInt(ALPHABET.length);
const FRAME = /^AA[A-Za-z0-9_~.!$*+,/;=?@&:-]+=$/;
const OFFSET = 33;
const MAX_URL = 512;
const MAX_FIELDS = 32;
const digits = "0123456789";
const lowerHex = digits + "abcdef", upperHex = digits + "ABCDEF";
const slug = "abcdefghijklmnopqrstuvwxyz0123456789-_";
const base64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const literal = /^[\x21-\x7e]*$/;
const fieldModes = profileDistribution([35, 185, 29, 13, 6, 32, 32, 6, 6, 9, 23]);
const lengths = profileDistribution(Array.from({ length: MAX_URL + 1 }, (_, index) => 4 + Math.round(1200 / (index + 2) ** 1.55)));
const pairCounts = profileDistribution(Array.from({ length: MAX_FIELDS }, (_, index) => 1 + Math.round(700 / (index + 1) ** 1.7)));
const shareable = payload => !/\.\.|\?\?|:~:|&[A-Za-z0-9]+;/.test(payload);

export const isStructuredQueryPayload = payload => typeof payload === "string" && payload.length <= 802 && FRAME.test(payload);

export function splitQuery(href) {
  const start = href.indexOf("?"), fragment = href.indexOf("#");
  const end = fragment < 0 ? href.length : fragment;
  if (start < 0 || start >= end) return null;
  const fields = href.slice(start + 1, end).split("&").map(field => {
    const equals = field.indexOf("=");
    return equals < 0 ? [field, null] : [field.slice(0, equals), field.slice(equals + 1)];
  });
  return { fields, head: href.slice(0, start) + href.slice(end) };
}

function reader(state) {
  return {
    read(model) {
      if (!state) throw new Error("Truncated structured query");
      const next = popIntegerSymbol(state, model);
      state = next.state;
      return next.symbol;
    },
    uniform(base) {
      const radix = BigInt(base), value = Number(state % radix);
      state /= radix;
      return value;
    },
    remaining: () => state
  };
}

function packUniform(state, text, alphabet) {
  const radix = BigInt(alphabet.length);
  for (let i = text.length - 1; i >= 0; i--) state = state * radix + BigInt(alphabet.indexOf(text[i]));
  return push(state, text.length, lengths);
}

function unpackUniform(input, alphabet, cap) {
  const count = input.read(lengths);
  if (count > cap) throw new Error("Query exceeds the output limit");
  let text = "";
  for (let i = 0; i < count; i++) text += alphabet[input.uniform(alphabet.length)];
  return text;
}

function packLiteral(state, text, resolve) {
  const contexts = new Uint32Array(text.length);
  let history = INTEGER_HISTORY_START;
  for (let i = text.length - 1; i >= 0; i--) {
    contexts[i] = history;
    history = integerHistoryWith(history, text.charCodeAt(i));
  }
  for (let i = 0; i < text.length; i++) state = push(state, text.charCodeAt(i) - OFFSET, resolve(contexts[i]));
  return push(state, text.length, lengths);
}

function unpackLiteral(input, resolve, cap) {
  const count = input.read(lengths);
  if (count > cap) throw new Error("Query exceeds the output limit");
  let history = INTEGER_HISTORY_START;
  const reversed = [];
  for (let i = 0; i < count; i++) {
    const code = input.read(resolve(history)) + OFFSET;
    reversed.push(code);
    history = integerHistoryWith(history, code);
  }
  return String.fromCharCode(...reversed.reverse());
}

function packEscapes(state, text) {
  for (let i = text.length - 3; i >= 0; i -= 3) state = (state << 8n) | BigInt(parseInt(text.slice(i + 1, i + 3), 16));
  return push(state, text.length / 3, lengths);
}

function unpackEscapes(input, upper, cap) {
  const count = input.read(lengths);
  if (count * 3 > cap) throw new Error("Escaped query exceeds the output limit");
  let value = "";
  for (let i = 0; i < count; i++) {
    const hex = input.uniform(256).toString(16).padStart(2, "0");
    value += "%" + (upper ? hex.toUpperCase() : hex);
  }
  return value;
}

const modes = [
  null, null,
  { pattern: /^\d+$/, alphabet: digits },
  { pattern: /^[0-9a-f]{3,}$/, alphabet: lowerHex },
  { pattern: /^[0-9A-F]{3,}$/, alphabet: upperHex },
  { pattern: /^[a-z0-9_-]{4,}$/, alphabet: slug },
  { pattern: /^[A-Za-z0-9_-]{4,}$/, alphabet: base64 },
  { pattern: /^(?:%[0-9a-f]{2}){2,}$/ },
  { pattern: /^(?:%[0-9A-F]{2}){2,}$/ }
];

function compile(entries) {
  return { symbols: entries.map(([value]) => value), indexes: new Map(entries.map(([value], index) => [value, index])),
    model: profileDistribution(entries.map(([, count]) => 1 + Math.round(Math.sqrt(count) * 12))) };
}

export function createQueryCodec({ model, specialized = true, references = true, useValues = true,
  transitions = false, conditionalFlag = false, base78 = false, hybridAlphabet = false }) {
  const keys = compile([[null, model.unknownKeys], ...model.keys]);
  const values = new Map(Object.entries(model.values).map(([key, entries]) => [key, compile(entries)]));
  const expanded = ALPHABET + ":&";
  const maximumRadix = base78 || hybridAlphabet ? BigInt(expanded.length) : RADIX;
  const flags = new Map(conditionalFlag ? model.presence.map(([key, counts]) => [key, profileDistribution(counts.map(count => count + 2))]) : []);
  const next = new Map(transitions ? model.context.map(([previous, entries]) => {
    const observed = new Map(entries);
    const total = entries.reduce((sum, [, count]) => sum + count, 0);
    const counts = keys.model.frequencies.map((frequency, index) => {
      const prior = frequency / keys.model.total;
      return 1 + Math.round(4096 * ((observed.get(index) ?? 0) + 32 * prior) / (total + 32));
    });
    return [previous, profileDistribution(counts)];
  }) : []);

  function packValue(state, value, key, earlier) {
    if (!value) return push(state, 0, fieldModes);
    let best = push(packLiteral(state, value, resolveIntegerUrlContext), 1, fieldModes);
    // Each fixed ANS operation is strictly increasing in state. The smallest
    // state here therefore remains the smallest under any preceding field.
    const tryMode = (rank, mode) => {
      const candidate = push(rank, mode, fieldModes);
      if (candidate < best) best = candidate;
    };
    if (specialized) for (let mode = 2; mode < modes.length; mode++) {
      const { pattern, alphabet } = modes[mode];
      if (pattern.test(value)) tryMode(alphabet ? packUniform(state, value, alphabet) : packEscapes(state, value), mode);
    }
    if (references) {
      const reused = earlier.lastIndexOf(value);
      if (reused >= 0) tryMode(push(state, earlier.length - reused - 1, lengths), 9);
    }
    if (useValues) {
      const known = values.get(key);
      const index = known?.indexes.get(value);
      if (index !== undefined) tryMode(push(state, index, known.model), 10);
    }
    return best;
  }

  function unpackValue(input, key, earlier, cap) {
    const mode = input.read(fieldModes);
    if (mode === 0) return "";
    if (mode === 1) return unpackLiteral(input, resolveIntegerUrlContext, cap);
    if (mode >= 2 && mode <= 6) return unpackUniform(input, modes[mode].alphabet, cap);
    if (mode === 7 || mode === 8) return unpackEscapes(input, mode === 8, cap);
    if (mode === 9) {
      const reference = input.read(lengths);
      const value = earlier.at(-1 - reference);
      if (value == null) throw new Error("Invalid query value reference");
      return value;
    }
    const known = values.get(key);
    if (!known) throw new Error("Invalid vocabulary lookup");
    return known.symbols[input.read(known.model)];
  }

  function encode(url, limit) {
    limit = Math.min(limit, 802);
    if (limit < 4 || url.href.length > MAX_URL || !url.search) return null;
    const query = splitQuery(url.href);
    if (!query || query.fields.length > MAX_FIELDS || !literal.test(url.href)) return null;
    const rankLimit = maximumRadix ** BigInt(limit - 3);
    let state = encodeIntegerUrlRank(new URL(query.head), rankLimit);
    if (state === null) return null;
    const earlier = query.fields.map(([, value]) => value);
    const keyIds = query.fields.map(([key]) => keys.indexes.get(key) ?? 0);
    for (let i = query.fields.length - 1; i >= 0; i--) {
      const [key, value] = query.fields[i];
      if (value !== null) state = packValue(state, value, key, earlier.slice(0, i));
      const index = keyIds[i];
      const flag = flags.get(index);
      state = flag ? push(state, Number(value !== null), flag) : (state << 1n) | BigInt(value !== null);
      if (!index) state = packLiteral(state, key, resolveIntegerUrlContext);
      state = push(state, index, next.get(i ? keyIds[i - 1] : -1) ?? keys.model);
      if (state >= rankLimit) return null;
    }
    state = push(state, query.fields.length - 1, pairCounts);
    if (state >= rankLimit) return null;
    const regular = "AA" + encodeRadixInteger(state, ALPHABET) + "=";
    const primary = regular.length <= limit && shareable(regular) ? regular : null;
    if (!base78 && !hybridAlphabet) return primary;
    const dense = "AA" + encodeRadixInteger(state, expanded) + "=";
    if (dense.length <= limit && shareable(dense) && (base78 || /[:&]/.test(dense))) {
      if (base78 || !primary || dense.length < primary.length) return dense;
    }
    return hybridAlphabet ? primary : null;
  }

  function decode(payload, maxCharacters = 802, maxBytes = MAX_URL) {
    if (!isStructuredQueryPayload(payload) || payload.length > maxCharacters || !shareable(payload)
      || (payload.length > 4 && payload[2] === ALPHABET[0])) throw new Error("Invalid structured query frame");
    const alphabet = base78 || (hybridAlphabet && /[:&]/.test(payload)) ? expanded : ALPHABET;
    const input = reader(decodeRadixInteger(payload.slice(2, -1), alphabet));
    const count = 1 + input.read(pairCounts);
    const earlier = [], fields = [];
    const limit = Math.min(maxBytes, MAX_URL);
    let cap = limit, previous = -1;
    for (let i = 0; i < count; i++) {
      const index = input.read(next.get(previous) ?? keys.model);
      const key = index ? keys.symbols[index] : unpackLiteral(input, resolveIntegerUrlContext, cap);
      cap -= key.length + 1;
      if (cap < 0) throw new Error("Query exceeds the output limit");
      const flag = flags.get(index);
      const value = (flag ? input.read(flag) : input.uniform(2)) ? unpackValue(input, key, earlier, cap) : null;
      if (/[&#=]/.test(key) || (value !== null && /[&#]/.test(value))) throw new Error("Invalid query field separator");
      if (value !== null) cap -= value.length + 1;
      if (cap < 0) throw new Error("Query exceeds the output limit");
      earlier.push(value);
      fields.push(value === null ? key : key + "=" + value);
      previous = index;
    }
    const headUrl = decodeIntegerUrlRank(input.remaining(), cap);
    if (splitQuery(headUrl)) throw new Error("Unexpected query in structured URL head");
    const hash = headUrl.indexOf("#"), index = hash < 0 ? headUrl.length : hash;
    const href = headUrl.slice(0, index) + "?" + fields.join("&") + headUrl.slice(index);
    const canonical = new URL(href);
    if (href.length > limit || canonical.href !== href || canonical.username || canonical.password) throw new Error("Invalid restored query URL");
    return href;
  }
  return { encode, decode };
}
