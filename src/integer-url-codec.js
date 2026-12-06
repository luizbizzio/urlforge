import { INTEGER_HISTORY_START, INTEGER_URL_PREFIXES, integerHistoryWith, loadIntegerModel, selectIntegerPrefix } from "./integer-url-model.js";
import { INTEGER_URL_MODEL_V1 } from "./integer-url-model-v1.js";
import { COMPACT_FRAGMENT_MARKERS, SAFE_FRAGMENT_ALPHABET, decodeRadixInteger, encodeRadixInteger } from "./output-encoding.js";
import { isShareableCompact } from "./compact-fragment.js";
import { isSpareStreamAlternate } from "./stream-codec.js";

const ALPHABET = SAFE_FRAGMENT_ALPHABET + "." + COMPACT_FRAGMENT_MARKERS;
const EXPANDED_ALPHABET = ALPHABET + ":&";
const EXPANDED_RADIX = BigInt(EXPANDED_ALPHABET.length);
const ALPHABET_FRAME = /^A[A-Za-z0-9_~.!$*+,/;=?@&:-]+=$/;
const hasExpandedDigit = payload => /[:&]/.test(payload);
const MAX_URL = 512;
const MAX_PAYLOAD = 802;
const OFFSET = 33;
let model;

export function pushIntegerSymbol(state, symbol, distribution) {
  const frequency = BigInt(distribution.frequencies[symbol]);
  // Combine quotient and remainder so each symbol needs only one division.
  return state + (state / frequency) * (BigInt(distribution.total) - frequency) + BigInt(distribution.starts[symbol]) + 1n;
}

export function popIntegerSymbol(state, distribution) {
  const rank = state - 1n;
  const total = BigInt(distribution.total);
  const slot = Number(rank % total);
  const symbol = distribution.symbolAt(slot);
  return { symbol, state: (rank / total) * BigInt(distribution.frequencies[symbol]) + BigInt(slot - distribution.starts[symbol]) };
}

export function isIntegerUrlPayload(payload) {
  return typeof payload === "string" && payload.length <= MAX_PAYLOAD && ALPHABET_FRAME.test(payload)
    && (payload.length === 3 || payload[1] !== ALPHABET[0])
    && !payload.includes("??") && !payload.includes("..")
    && (hasExpandedDigit(payload) ? isShareableCompact(payload) : isSpareStreamAlternate(payload));
}

export function encodeIntegerUrl(url, limit) {
  const payloadLimit = Math.min(limit, MAX_PAYLOAD);
  if (payloadLimit < 3 || url.href.length > MAX_URL || !/^[\x21-\x7e]+$/.test(url.href)) return null;
  const rank = encodeIntegerUrlRank(url, EXPANDED_RADIX ** BigInt(payloadLimit - 2));
  if (rank === null) return null;
  const regular = "A" + encodeRadixInteger(rank, ALPHABET) + "=";
  const best = regular.length <= payloadLimit && isIntegerUrlPayload(regular) ? regular : null;
  const expandedLimit = best ? best.length - 1 : payloadLimit;
  if (expandedLimit < 3 || rank >= EXPANDED_RADIX ** BigInt(expandedLimit - 2)) return best;
  const expanded = "A" + encodeRadixInteger(rank, EXPANDED_ALPHABET) + "=";
  // A new digit identifies radix 78. Older alternate streams exclude both digits.
  return hasExpandedDigit(expanded) && isIntegerUrlPayload(expanded) ? expanded : best;
}

const getModel = () => model ??= loadIntegerModel(INTEGER_URL_MODEL_V1);
export const resolveIntegerUrlContext = history => getModel().resolve(history);
export const integerUrlProfileModel = () => getModel().profiles;

export function encodeIntegerUrlRank(url, limitRank) {
  const { profiles, resolve } = getModel();
  const profile = selectIntegerPrefix(url);
  const tail = url.href.slice(INTEGER_URL_PREFIXES[profile].length);
  const limitState = (limitRank / BigInt(profiles.total) + 1n) * BigInt(profiles.frequencies[profile]);

  // The model reads the tail right to left. The integer coder inserts that
  // sequence in reverse order, using the history we collect on the first pass.
  const contexts = new Uint32Array(tail.length);
  let history = INTEGER_HISTORY_START;
  for (let i = tail.length - 1; i >= 0; i--) {
    contexts[i] = history;
    history = integerHistoryWith(history, tail.charCodeAt(i));
  }
  let state = 0n;
  for (let i = 0; i < tail.length; i++) {
    state = pushIntegerSymbol(state, tail.charCodeAt(i) - OFFSET, resolve(contexts[i]));
    if (state > limitState) return null;
  }
  const rank = pushIntegerSymbol(state, profile, profiles);
  return rank >= limitRank ? null : rank;
}

export function decodeIntegerUrl(payload, maxCharacters, maxBytes) {
  if (payload.length > maxCharacters || (payload.length > 3 && payload[1] === ALPHABET[0])) throw new Error("Invalid integer URL frame");
  const alphabet = hasExpandedDigit(payload) ? EXPANDED_ALPHABET : ALPHABET;
  const rank = decodeRadixInteger(payload.slice(1, -1), alphabet);
  return decodeIntegerUrlRank(rank, maxBytes);
}

export function decodeIntegerUrlRank(rank, maxBytes) {
  if (!rank) throw new Error("Missing integer URL profile");
  const current = getModel();
  const prefixState = popIntegerSymbol(rank, current.profiles);
  const prefix = INTEGER_URL_PREFIXES[prefixState.symbol];
  const limit = Math.min(MAX_URL, maxBytes) - prefix.length;
  if (limit < 0) throw new Error("Integer URL exceeds the decoded limit");

  let state = prefixState.state, history = INTEGER_HISTORY_START;
  const tail = [];
  // Adding one on encode reserves zero as the only terminal state. Each pop
  // strictly decreases the state, and the URL limit bounds total decoding work.
  while (state) {
    if (tail.length >= limit) throw new Error("Integer URL exceeds the decoded limit");
    const next = popIntegerSymbol(state, current.resolve(history));
    state = next.state;
    const code = next.symbol + OFFSET;
    tail.push(code);
    history = integerHistoryWith(history, code);
  }
  return prefix + String.fromCharCode(...tail.reverse());
}
