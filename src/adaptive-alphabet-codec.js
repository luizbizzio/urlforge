import { encodePair, frameCapacity } from "./paired-frame.js";
import { encodeMarkedRadix } from "./marked-radix.js";
import { COMPACT_HISTORY_START, advanceCompactHistory, getContextModel } from "./compact-context-codec.js";
import { isShareableCompact } from "./compact-fragment.js";
import { INTEGER_URL_PREFIXES, selectIntegerPrefix } from "./integer-url-model.js";

import { integerUrlProfileModel, popIntegerSymbol, pushIntegerSymbol } from "./integer-url-codec.js";

const OFFSET = 33;
const SYMBOLS = 94;
const WEIGHT = 1024;
const EXPERT_TOTAL = 4096;
const TOTAL = 16384;
const TOTAL_BIG = BigInt(TOTAL);
const lower = "abcdefghijklmnopqrstuvwxyz", upper = lower.toUpperCase(), digits = "0123456789";
const base64 = upper + lower + digits + "-_";
const isWord = Array.from({ length: SYMBOLS }, (_, index) => base64.includes(String.fromCharCode(index + OFFSET)));
const classes = [digits, digits + "abcdef", digits + "ABCDEF", lower + digits + "-_", base64, upper + digits + "-_"];
const modelFor = letters => {
  let count = 0;
  const cdf = new Uint16Array(SYMBOLS + 1);
  for (let i = 0; i < SYMBOLS; i++) {
    count += Number(letters.includes(String.fromCharCode(OFFSET + i)));
    cdf[i + 1] = Math.floor(count * EXPERT_TOTAL / letters.length);
  }
  return cdf;
};
const cdfs = classes.map(modelFor);
const wordByBase = new WeakMap();

function lexicalStats(model) {
  let known = wordByBase.get(model);
  if (!known) {
    const cumulative = new Uint16Array(SYMBOLS + 1);
    for (let i = 0; i < SYMBOLS; i++) cumulative[i + 1] = cumulative[i] + (isWord[i] ? model.frequencies[i] : 0);
    known = { cumulative, mass: cumulative[SYMBOLS] };
    wordByBase.set(model, known);
  }
  return known;
}

const configuration = { initial: [826, 42, 37, 32, 25, 48, 14], share: 16, wireTag: 0 };

function createPredictor(config) {
  const resolve = getContextModel();
  const prior = config.initial;
  const weights = prior.slice();
  const next = new Float64Array(weights.length);
  let history = COMPACT_HISTORY_START, base, lexical;
  function refresh() {
    base = resolve(history);
    lexical = lexicalStats(base);
  }
  refresh();

  function start(symbol) {
    if (symbol === SYMBOLS) return TOTAL;
    let expertMass = 0;
    for (let i = 0; i < cdfs.length; i++) expertMass += weights[i + 1] * cdfs[i][symbol];
    const cdf = base.starts[symbol] * WEIGHT * EXPERT_TOTAL
      + expertMass * lexical.mass - (WEIGHT - weights[0]) * lexical.cumulative[symbol] * EXPERT_TOTAL;
    const denominator = base.total * WEIGHT * EXPERT_TOTAL;
    return symbol + Math.floor((TOTAL - SYMBOLS) * cdf / denominator);
  }

  function accept(symbol) {
    if (!isWord[symbol]) {
      for (let i = 0; i < weights.length; i++) weights[i] = prior[i];
    } else {
      next[0] = weights[0] * base.frequencies[symbol] * EXPERT_TOTAL;
      let posteriorTotal = next[0];
      for (let i = 0; i < cdfs.length; i++) {
        const cdf = cdfs[i];
        next[i + 1] = weights[i + 1] * lexical.mass * (cdf[symbol + 1] - cdf[symbol]);
        posteriorTotal += next[i + 1];
      }
      let allocated = 0;
      for (let i = 1; i < weights.length; i++) {
        weights[i] = Math.floor(((WEIGHT - config.share) * next[i] / posteriorTotal)
          + prior[i] * config.share / WEIGHT);
        allocated += weights[i];
      }
      weights[0] = WEIGHT - allocated;
    }
    history = advanceCompactHistory(history, symbol + OFFSET);
    refresh();
  }
  return { start, accept };
}

export function encodeMixture(url, limit, config = configuration, allowPair = false) {
  limit = Math.min(802, limit);
  if (limit < 3 || url.href.length > 512 || !/^[\x21-\x7e]+$/.test(url.href)) return null;
  const profile = selectIntegerPrefix(url);
  const tail = url.href.slice(INTEGER_URL_PREFIXES[profile].length);
  const space = frameCapacity(limit, allowPair);
  const capacity = config.wireTag === undefined ? space : (space + 1n - BigInt(config.wireTag)) / 2n;
  const profiles = integerUrlProfileModel();
  const maxState = (capacity / BigInt(profiles.total) + 1n) * BigInt(profiles.frequencies[profile]);
  const pred = createPredictor(config);
  const starts = new Uint16Array(tail.length), widths = new Uint16Array(tail.length);
  for (let i = tail.length - 1; i >= 0; i--) {
    const symbol = tail.charCodeAt(i) - OFFSET;
    starts[i] = pred.start(symbol);
    widths[i] = pred.start(symbol + 1) - starts[i];
    pred.accept(symbol);
  }
  let state = 0n;
  for (let i = 0; i < tail.length; i++) {
    const width = BigInt(widths[i]);
    state += (state / width) * (TOTAL_BIG - width) + BigInt(starts[i]) + 1n;
    if (state > maxState) return null;
  }
  let rank = pushIntegerSymbol(state, profile, profiles);
  if (config.wireTag !== undefined) rank = rank * 2n + BigInt(config.wireTag);
  const paired = allowPair && encodePair(rank * 2n + 1n, limit);
  if (paired) return paired;
  const body = encodeMarkedRadix(rank, limit - 2);
  if (!body) return null;
  const payload = "A" + body + "&";
  return !/\.\.|\?\?/.test(payload) && isShareableCompact(payload) ? payload : null;
}

export function decodeRank(rank) {
  if (!rank) throw new Error("Missing mixture profile");
  const config = configuration;
  const profiles = integerUrlProfileModel();
  const profile = popIntegerSymbol(rank, profiles);
  const prefix = INTEGER_URL_PREFIXES[profile.symbol];
  const pred = createPredictor(config);
  const chars = [];
  let state = profile.state;
  while (state) {
    if (chars.length + prefix.length >= 512) throw new Error("Mixture size limit");
    const slot = Number((state - 1n) % TOTAL_BIG);
    let low = 0, high = SYMBOLS;
    while (high - low > 1) {
      const mid = (low + high) >>> 1;
      if (pred.start(mid) <= slot) low = mid;
      else high = mid;
    }
    const start = pred.start(low), width = pred.start(low + 1) - start;
    state = (state - 1n) / TOTAL_BIG * BigInt(width) + BigInt(slot - start);
    pred.accept(low);
    chars.push(low + OFFSET);
  }
  return prefix + String.fromCharCode(...chars.reverse());
}
