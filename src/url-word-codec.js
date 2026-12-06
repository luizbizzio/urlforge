import { decodeArithmeticWithResolver, encodeArithmeticWithResolver } from "./codec.js";
import { COMPACT_FRAGMENT_MARKERS, SAFE_FRAGMENT_ALPHABET, decodeRadixInteger, encodeRadixInteger } from "./output-encoding.js";
import { SUFFIX_END, SUFFIX_HISTORY_START, suffixSymbolAt } from "./suffix-context.js";
import { suffixModelForHistory } from "./suffix-codec.js";

const ALPHABET = SAFE_FRAGMENT_ALPHABET + "." + COMPACT_FRAGMENT_MARKERS;
const TAG = "AAW", TRAILER = "+";
const MAX_URL_LENGTH = 512;
const OFFSET = 33, WORD = SUFFIX_END + 1;
const WORD_OFFSET = 512;
const WORD_FREQUENCY = 160;
const MODEL_CACHE_LIMIT = 256;
const START = SUFFIX_HISTORY_START.charCodeAt(0);
const INITIAL = (START << 14) | (START << 7) | START;
const historyWith = (history, code) => ((history & 0x3fff) << 7) | code;
const cost = (model, symbol) => Math.log2(model.total / model.frequencies[symbol]);
const tokenModels = new Map();

export const isWordPayload = payload => typeof payload === "string" && payload.startsWith(TAG) && payload.endsWith(TRAILER);

function makeModel(frequencies) {
  let total = 0;
  const starts = frequencies.map(value => {
    const start = total;
    total += value;
    return start;
  });
  return { frequencies, starts, total, symbolAt: suffixSymbolAt };
}

function tokenModel(history) {
  const base = suffixModelForHistory(history);
  const cached = tokenModels.get(base);
  if (cached) return cached;
  const starts = new Uint16Array(WORD + 1);
  const frequencies = new Uint16Array(WORD + 1);
  starts.set(base.starts);
  frequencies.set(base.frequencies);
  starts[WORD] = base.total;
  frequencies[WORD] = WORD_FREQUENCY;
  const model = { starts, frequencies, total: base.total + WORD_FREQUENCY, symbolAt: suffixSymbolAt };
  if (tokenModels.size === MODEL_CACHE_LIMIT) tokenModels.delete(tokenModels.keys().next().value);
  tokenModels.set(base, model);
  return model;
}

function measurePlan(text, byInitial, wordModel) {
  const literalCosts = new Float64Array(text.length + 1);
  const tokenCosts = new Float64Array(text.length);
  const choices = new Int32Array(text.length).fill(-1);
  let history = INITIAL;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const base = suffixModelForHistory(history);
    const total = base.total + WORD_FREQUENCY;
    literalCosts[i + 1] = literalCosts[i] + Math.log2(total / base.frequencies[code - OFFSET]);
    tokenCosts[i] = Math.log2(total / WORD_FREQUENCY);
    history = historyWith(history, code);
  }
  const costs = new Float64Array(text.length + 1);
  for (let i = text.length - 1; i >= 0; i--) {
    costs[i] = literalCosts[i + 1] - literalCosts[i] + costs[i + 1];
    for (const { word, index } of byInitial.get(text.slice(i, i + 2)) ?? []) {
      if (!text.startsWith(word, i)) continue;
      const candidate = costs[i + word.length] + tokenCosts[i] + cost(wordModel, index);
      if (candidate < costs[i]) {
        costs[i] = candidate;
        choices[i] = index;
      }
    }
  }
  return { choices, bits: costs[0] };
}

function streamResolver(words, wordModel, cap) {
  let history = INITIAL, expectingWord = false, output = "";
  return {
    model(previous) {
      if (previous === 256) return tokenModel(history);
      if (previous === WORD && !expectingWord) {
        expectingWord = true;
        return wordModel;
      }
      const text = expectingWord ? words[previous - WORD_OFFSET] : String.fromCharCode(previous + OFFSET);
      expectingWord = false;
      if (text.length + output.length > cap) throw new Error("Dictionary output exceeds the URL limit");
      for (let i = 0; i < text.length; i++) history = historyWith(history, text.charCodeAt(i));
      output += text;
      return tokenModel(history);
    },
    result: () => output,
    isExpectingWord: () => expectingWord
  };
}

export function createWordCodec(routes, entries) {
  const words = entries.map(([word]) => word);
  const byInitial = new Map();
  words.forEach((word, index) => {
    const key = word.slice(0, 2);
    if (!byInitial.has(key)) byInitial.set(key, []);
    byInitial.get(key).push({ word, index });
  });
  const wordModel = makeModel(entries.map(([, count]) => Math.max(1, Math.round(Math.sqrt(count)))));
  // Keep dictionary indices disjoint from the arithmetic coder's initial and end symbols.
  const wireWordModel = {
    total: wordModel.total,
    starts: Array(WORD_OFFSET).concat(wordModel.starts),
    frequencies: Array(WORD_OFFSET).concat(wordModel.frequencies),
    symbolAt(scaled) { return WORD_OFFSET + wordModel.symbolAt(scaled); }
  };
  const prefixes = ["https://", "http://", ...routes];
  const selectorRadix = BigInt(prefixes.length);
  const byOrigin = new Map();
  for (const [index, prefix] of prefixes.slice(2).entries()) {
    const { origin } = new URL(prefix);
    if (!byOrigin.has(origin)) byOrigin.set(origin, []);
    byOrigin.get(origin).push({ prefix, index: index + 2 });
  }
  for (const entries of byOrigin.values()) entries.sort((a, b) => b.prefix.length - a.prefix.length);

  function encode(url, limit) {
    if (limit < 8 || url.href.length > MAX_URL_LENGTH) return null;
    const match = byOrigin.get(url.origin)?.find(({ prefix }) => url.href.startsWith(prefix));
    const index = match?.index ?? Number(url.protocol === "http:");
    const tail = url.href.slice(prefixes[index].length);
    if (tail.length < 6 || !/^[\x21-\x7e]+$/.test(tail)) return null;
    const maxBits = Math.floor((limit - TAG.length - TRAILER.length) * Math.log2(ALPHABET.length) - Math.log2(prefixes.length));
    const plan = measurePlan(tail, byInitial, wordModel);
    if (plan.bits > maxBits + 2 || !plan.choices.some(index => index >= 0)) return null;
    const tokens = [];
    for (let i = 0; i < tail.length;) {
      const match = plan.choices[i];
      if (match < 0) tokens.push(tail.charCodeAt(i++) - OFFSET);
      else {
        tokens.push(WORD, WORD_OFFSET + match);
        i += words[match].length;
      }
    }
    tokens.push(SUFFIX_END);
    const resolver = streamResolver(words, wireWordModel, tail.length);
    const bits = encodeArithmeticWithResolver(tokens, resolver.model, maxBits);
    if (!bits) return null;
    const rank = BigInt("0b1" + bits.join("")) * selectorRadix + BigInt(index);
    const payload = TAG + encodeRadixInteger(rank, ALPHABET) + TRAILER;
    return payload.length <= limit ? payload : null;
  }

  function decode(payload, limit, maxBytes) {
    if (payload.length > limit || !isWordPayload(payload) || payload[TAG.length] === ALPHABET[0]) throw new Error("Invalid dictionary frame");
    const rank = decodeRadixInteger(payload.slice(TAG.length, -1), ALPHABET);
    const prefix = prefixes[Number(rank % selectorRadix)];
    const tailLimit = Math.min(maxBytes, MAX_URL_LENGTH) - prefix.length;
    const stream = rank / selectorRadix;
    if (!stream || tailLimit < 6) throw new Error("Invalid dictionary stream");
    const bits = Uint8Array.from(stream.toString(2).slice(1), Number);
    const resolver = streamResolver(words, wireWordModel, tailLimit);
    decodeArithmeticWithResolver(bits, 2 * tailLimit + 1, resolver.model, SUFFIX_END);
    const tail = resolver.result();
    if (resolver.isExpectingWord() || tail.length < 6) throw new Error("Invalid dictionary tail");
    return prefix + tail;
  }
  return { encode, decode };
}
