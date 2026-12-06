import { encodePair, frameCapacity } from "./paired-frame.js";
import { isShareableCompact } from "./compact-fragment.js";
import { INTEGER_URL_PREFIXES, selectIntegerPrefix } from "./integer-url-model.js";
import { integerUrlProfileModel, popIntegerSymbol, pushIntegerSymbol } from "./integer-url-codec.js";
import { SUFFIX_HISTORY_START } from "./suffix-context.js";
import { decodeMarkedRadix, encodeMarkedRadix } from "./marked-radix.js";
import { COMPACT_CONTEXT_MODEL_V1 } from "./compact-context-model-v1.js";
import { loadCompactContexts } from "./compact-context-model.js";

// The legacy adaptive fallback ends in "@" but disallows both marked digits.
// Old compact headers also reject this leading zero on multi-digit bodies.
const ALLOWED_FRAME = /^A[A-Za-z0-9_~.!$*+,/;=?@&:-]+@$/;
const MAX_PAYLOAD = 802;
const MAX_URL = 512;
const OFFSET = 33;
const HISTORY_MASK = 128 ** 4;
const START = SUFFIX_HISTORY_START.charCodeAt(0);
export const COMPACT_HISTORY_START = START * (128 ** 4 + 128 ** 3 + 128 ** 2 + 128 + 1);
export const advanceCompactHistory = (history, code) => history % HISTORY_MASK * 128 + code;
const shareable = payload => !/\.\.|\?\?/.test(payload) && isShareableCompact(payload);
let contextModel;
export const getContextModel = () => contextModel ??= loadCompactContexts(COMPACT_CONTEXT_MODEL_V1);

export function isCompactContextPayload(payload) {
  return typeof payload === "string" && payload.length <= MAX_PAYLOAD && payload.endsWith("@") && ALLOWED_FRAME.test(payload)
    && /[:&]/.test(payload.slice(1, -1)) && shareable(payload);
}

function encodeCompactContextRank(url, resolve, limitRank) {
  const prefixes = integerUrlProfileModel();
  const profile = selectIntegerPrefix(url);
  const tail = url.href.slice(INTEGER_URL_PREFIXES[profile].length);
  const maxState = (limitRank / BigInt(prefixes.total) + 1n) * BigInt(prefixes.frequencies[profile]);
  const contexts = new Float64Array(tail.length);
  let history = COMPACT_HISTORY_START;
  for (let i = tail.length - 1; i >= 0; i--) {
    contexts[i] = history;
    history = advanceCompactHistory(history, tail.charCodeAt(i));
  }
  let state = 0n;
  for (let i = 0; i < tail.length; i++) {
    state = pushIntegerSymbol(state, tail.charCodeAt(i) - OFFSET, resolve(contexts[i]));
    if (state > maxState) return null;
  }
  const rank = pushIntegerSymbol(state, profile, prefixes);
  return rank >= limitRank ? null : rank;
}

export function decodeCompactContextRank(rank, maxBytes, resolve = getContextModel()) {
  if (!rank) throw new Error("Missing compact URL profile");
  const current = popIntegerSymbol(rank, integerUrlProfileModel());
  const prefix = INTEGER_URL_PREFIXES[current.symbol];
  const limit = Math.min(MAX_URL, maxBytes) - prefix.length;
  if (limit < 0) throw new Error("Compact URL exceeds the decoded limit");

  const reversed = [];
  let state = current.state, history = COMPACT_HISTORY_START;
  while (state) {
    if (reversed.length >= limit) throw new Error("Compact URL exceeds the decoded limit");
    const next = popIntegerSymbol(state, resolve(history));
    const code = next.symbol + OFFSET;
    reversed.push(code);
    history = advanceCompactHistory(history, code);
    state = next.state;
  }
  return prefix + String.fromCharCode(...reversed.reverse());
}

export function encodeCompactContext(url, limit, resolve, allowPair = false) {
  limit = Math.min(limit, MAX_PAYLOAD);
  if (limit < 3 || url.href.length > MAX_URL || !/^[\x21-\x7e]+$/.test(url.href)) return null;
  const capacity = frameCapacity(limit, allowPair);
  const rank = encodeCompactContextRank(url, resolve ?? getContextModel(), capacity);
  if (rank === null) return null;
  const paired = allowPair && encodePair(rank * 2n, limit);
  if (paired) return paired;
  const body = encodeMarkedRadix(rank, limit - 2);
  if (!body) return null;
  const payload = "A" + body + "@";
  return shareable(payload) ? payload : null;
}

export function decodeCompactContext(payload, maxCharacters, maxBytes) {
  if (payload.length > maxCharacters || !isCompactContextPayload(payload)) throw new Error("Invalid compact URL frame");
  const rank = decodeMarkedRadix(payload.slice(1, -1));
  return decodeCompactContextRank(rank, maxBytes, getContextModel());
}
