import { decodeArithmeticWithResolver, encodeArithmeticWithResolver } from "./codec.js";
import { decodeDenseStreamFragment, encodeDenseStreamFragment, isDenseStreamFragment, isShareableCompact } from "./compact-fragment.js";
import { BASE64URL_ALPHABET, COMPACT_FRAGMENT_MARKERS, EXPANDED_FRAGMENT_MARKERS, SAFE_FRAGMENT_ALPHABET, decodeRadixInteger, encodeRadixInteger } from "./output-encoding.js";
import { SUFFIX_END, SUFFIX_HISTORY_START, suffixSymbolAt } from "./suffix-context.js";
import { decodeSuffix, encodeSuffix, suffixModelForHistory } from "./suffix-codec.js";

const WIRE_ALPHABET = SAFE_FRAGMENT_ALPHABET + "." + COMPACT_FRAGMENT_MARKERS + EXPANDED_FRAGMENT_MARKERS;
const FALLBACK_ALPHABET = WIRE_ALPHABET.replace(/[&:]/g, "");
const BITS_PER_DIGIT = Math.log2(WIRE_ALPHABET.length);
const STREAM_ENDINGS = "+=";
const ADAPTIVE_ENDINGS = "$@";
const FIXED_ENDINGS = "/&";
const ENDING_PAIRS = [STREAM_ENDINGS, FIXED_ENDINGS, ADAPTIVE_ENDINGS];
const FRAME_ENDINGS = ENDING_PAIRS.join("");
const STREAM_FORMAT = 0, FIXED_FORMAT = 1, ADAPTIVE_FORMAT = 2;
const START = SUFFIX_HISTORY_START.charCodeAt(0);
const INITIAL_HISTORY = (START << 14) | (START << 7) | START;
const LITERAL_OFFSET = 33;
const COPY = SUFFIX_END + 1;
const DICTIONARY = COPY + 1;
const FIRST_PACKED = DICTIONARY + 1;
const PACKED_ALPHABETS = [
  BASE64URL_ALPHABET, "abcdefghijklmnopqrstuvwxyz0123456789-_",
  "0123456789abcdef", "0123456789ABCDEF", "0123456789"
];
const MAX_NUMBER = 65536;
const MATCH_ATTEMPTS = 12;

// Order is part of the wire format. Entries can match anywhere in the URL.
const WORDS = [
  "www.", "example.com/", "github.com/", "en.wikipedia.org/wiki/", "www.google.com/", "www.youtube.com/",
  "news.ycombinator.com/", "reddit.com/", "docs.example.com/", "api.example.com/", "shop.example.com/",
  ".com/", ".org/", ".net/", ".co.uk/", ".github.io/", ".gov/", ".edu/",
  "/blob/main/", "/commit/", "/pull/", "/issues/", "/releases/", "/wiki/", "/articles/", "/products/",
  "/organizations/", "/resources/", "/images/", "/events/", "/archive/", "/users/", ".html", ".aspx",
  "search?q=", "watch?v=", "redirect_uri=", "client_id=", "X-Amz-Signature=", "X-Amz-Credential=",
  "utm_source=", "utm_medium=", "utm_campaign=", "utm_content=", "X-Signature=", "X-Expires=", "X-Credential=",
  "&source=", "&page=", "&limit=", "&language=", "&locale=", "#comments", "https%3A%2F%2F", "http%3A%2F%2F"
];
const wordsByInitial = new Map();
for (const [index, word] of WORDS.entries()) {
  if (!wordsByInitial.has(word[0])) wordsByInitial.set(word[0], []);
  wordsByInitial.get(word[0]).push({ word, index });
}

function probabilityModel(frequencies) {
  let total = 0;
  const starts = frequencies.map(frequency => {
    const start = total;
    total += frequency;
    return start;
  });
  return { frequencies, starts, total, symbolAt: suffixSymbolAt };
}

const uniformModel = size => probabilityModel(Array(size).fill(1));
const WORD_MODEL = uniformModel(WORDS.length);
const PACKED_MODELS = PACKED_ALPHABETS.map(alphabet => uniformModel(alphabet.length));
// Base-16 integers mark each continuation in the high bit of the symbol.
const INTEGER_MODEL = probabilityModel(Array.from({ length: 32 }, (_, symbol) => symbol < 16 ? 4 : 1));
const SCHEME_MODEL = probabilityModel([1, 15]);
const TOKEN_FREQUENCIES = [112, 112, 28, 28, 21, 14, 14];
const tokenModels = new WeakMap();

// The prefix order is part of the wire format. The last two entries swap the
// separators in wiki titles so the text model sees more familiar word breaks.
const URL_PREFIXES = [
  "en.wikipedia.org/wiki/", "github.com/", "www.google.com/search?q=", "www.youtube.com/watch?v=", "youtu.be/",
  "news.ycombinator.com/item?id=", "www.reddit.com/r/", "www.amazon.com/", "www.instagram.com/", "www.linkedin.com/",
  "www.facebook.com/", "twitter.com/", "x.com/", "apps.apple.com/", "play.google.com/", "maps.google.com/",
  "developer.mozilla.org/", "stackoverflow.com/questions/", "en.m.wikipedia.org/wiki/", "www.wikidata.org/wiki/",
  "example.com/", "medium.com/", "www.nytimes.com/", "www.bbc.com/", "www.microsoft.com/", "docs.google.com/",
  "support.google.com/", "www.apple.com/", "gist.github.com/", "commons.wikimedia.org/wiki/",
  "en.wikipedia.org/wiki/", "en.m.wikipedia.org/wiki/"
];
const SWAPPED_PREFIX_START = 30;
const PREFIX_RADIX = BigInt(URL_PREFIXES.length);

function swapWordSeparators(text) {
  // The template applies to path titles. Query and fragment spelling is literal.
  const end = text.search(/[?#]/);
  const path = end === -1 ? text : text.slice(0, end);
  return path.replace(/[-_]/g, char => char === "-" ? "_" : "-") + (end === -1 ? "" : text.slice(end));
}

function tokenModel(history) {
  const base = suffixModelForHistory(history);
  if (!tokenModels.has(base)) {
    tokenModels.set(base, probabilityModel([...base.frequencies, ...TOKEN_FREQUENCIES]));
  }
  return tokenModels.get(base);
}

function updateHistory(history, charCode) {
  return ((history & 0x3fff) << 7) | charCode;
}

function addInteger(tokens, value) {
  while (value >= 16) {
    tokens.push(16 | (value & 15));
    value >>>= 4;
  }
  tokens.push(value);
}

const symbolCost = (model, symbol) => Math.log2(model.total / model.frequencies[symbol]);
function integerCost(value) {
  let cost = symbolCost(INTEGER_MODEL, value & 15);
  while (value >= 16) {
    cost += symbolCost(INTEGER_MODEL, 16);
    value >>>= 4;
  }
  return cost;
}

function findRepeats(text) {
  const recent = new Map(), previous = new Int32Array(text.length).fill(-1);
  for (let position = 0; position + 4 <= text.length; position++) {
    const key = text.slice(position, position + 4);
    previous[position] = recent.get(key) ?? -1;
    recent.set(key, position);
  }
  const nextRepeat = new Uint32Array(text.length + 1).fill(text.length);
  for (let position = text.length - 8; position >= 0; position--) {
    const match = previous[position];
    nextRepeat[position] = match >= 0 && text.startsWith(text.slice(position, position + 8), match)
      ? position : nextRepeat[position + 1];
  }
  return { previous, nextRepeat };
}

function plan(text, secure) {
  let history = INITIAL_HISTORY;
  const literalCosts = new Float64Array(text.length + 1);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    literalCosts[i + 1] = literalCosts[i] + symbolCost(tokenModel(history), code - LITERAL_OFFSET);
    history = updateHistory(history, code);
  }

  const tokens = [Number(secure)], { previous, nextRepeat } = findRepeats(text);
  const tokenCosts = tokenModel(history);
  const copyCost = symbolCost(tokenCosts, COPY), wordCost = symbolCost(tokenCosts, DICTIONARY) + Math.log2(WORDS.length);
  const packedCosts = PACKED_ALPHABETS.map((_, kind) => symbolCost(tokenCosts, FIRST_PACKED + kind));
  const runEnds = PACKED_ALPHABETS.map(() => 0);
  for (let position = 0; position < text.length;) {
    let best = { length: 1, saving: 0, symbols: [text.charCodeAt(position) - LITERAL_OFFSET] };
    const consider = (length, cost, symbols) => {
      const saving = literalCosts[position + length] - literalCosts[position] - cost;
      if (saving > best.saving) best = { length, saving, symbols };
    };
    for (const { word, index } of wordsByInitial.get(text[position]) ?? []) {
      if (text.startsWith(word, position)) consider(word.length, wordCost, [DICTIONARY, index]);
    }

    const remaining = text.length - position;
    if (remaining >= 4) {
      let match = previous[position];
      for (let attempt = 0; match >= 0 && attempt < MATCH_ATTEMPTS; attempt++) {
        const distance = position - match;
        let length = 4;
        while (length < remaining && text[position + length] === text[match + length]) length++;
        const cost = copyCost + integerCost(distance - 1) + integerCost(length - 4);
        if (literalCosts[position + length] - literalCosts[position] - cost > best.saving) {
          const symbols = [COPY];
          addInteger(symbols, distance - 1);
          addInteger(symbols, length - 4);
          consider(length, cost, symbols);
        }
        if (length === remaining) break;
        match = previous[match];
      }
    }

    // Bucket similar bytes together so random identifiers pay only for their alphabet.
    for (const [kind, alphabet] of PACKED_ALPHABETS.entries()) {
      if (runEnds[kind] <= position) {
        let end = position;
        while (end < text.length && alphabet.includes(text[end])) end++;
        runEnds[kind] = end;
      }
      // A packed run can stop before a copy even when both use the same alphabet.
      const length = Math.min(runEnds[kind], nextRepeat[position + 1]) - position;
      if (length < 6) continue;
      const cost = packedCosts[kind] + integerCost(length - 6) + length * Math.log2(alphabet.length);
      if (literalCosts[position + length] - literalCosts[position] - cost <= best.saving) continue;
      const symbols = [FIRST_PACKED + kind];
      addInteger(symbols, length - 6);
      for (let i = 0; i < length; i++) symbols.push(alphabet.indexOf(text[position + i]));
      consider(length, cost, symbols);
    }

    for (const symbol of best.symbols) tokens.push(symbol);
    position += best.length;
  }
  tokens.push(SUFFIX_END);
  return tokens;
}

// The arithmetic coder asks for the next model after each symbol. Advance the
// same state on encode and decode, including the text written by each copy.
function streamResolver(maxUrlBytes) {
  const values = [];
  let history = INITIAL_HISTORY;
  let scheme, limit, field = "scheme", value = 0, shift = 0, distance, kind, remaining;
  function emit(code) {
    if (values.length >= limit) throw new Error("Stream URL limit exceeded");
    values.push(code);
    history = updateHistory(history, code);
  }
  function emitWord(word) {
    for (let i = 0; i < word.length; i++) emit(word.charCodeAt(i));
  }
  return {
    model(previous) {
      if (previous === 256) return SCHEME_MODEL;
      if (field === "scheme") {
        scheme = previous === 1 ? "https://" : "http://";
        limit = maxUrlBytes - scheme.length;
        if (limit < 0) throw new Error("Stream URL limit exceeded");
        field = "token";
      } else if (field === "token") {
        if (previous < SUFFIX_END) emit(previous + LITERAL_OFFSET);
        else if (previous === COPY) field = "distance";
        else if (previous === DICTIONARY) field = "word";
        else {
          field = "packedLength";
          kind = previous - FIRST_PACKED;
        }
      } else if (field === "word") {
        emitWord(WORDS[previous]);
        field = "token";
      } else if (field === "packed") {
        emit(PACKED_ALPHABETS[kind].charCodeAt(previous));
        if (--remaining === 0) field = "token";
      } else {
        value += (previous & 15) * 2 ** shift;
        if (value >= MAX_NUMBER || shift >= 16) throw new Error("Invalid stream integer");
        if (previous & 16) {
          shift += 4;
          return INTEGER_MODEL;
        }
        if (shift && previous === 0) throw new Error("Noncanonical stream integer");
        if (field === "distance") {
          distance = value + 1;
          if (distance > values.length) throw new Error("Invalid stream copy distance");
          field = "copyLength";
        } else if (field === "copyLength") {
          const length = value + 4;
          if (length > limit - values.length) throw new Error("Stream URL limit exceeded");
          for (let i = 0; i < length; i++) emit(values[values.length - distance]);
          field = "token";
        } else {
          remaining = value + 6;
          if (remaining > limit - values.length) throw new Error("Stream URL limit exceeded");
          field = "packed";
        }
        value = shift = 0;
      }
      if (field === "token") return tokenModel(history);
      if (field === "word") return WORD_MODEL;
      if (field === "packed") return PACKED_MODELS[kind];
      return INTEGER_MODEL;
    },
    url() {
      return scheme + new TextDecoder().decode(Uint8Array.from(values));
    }
  };
}

// Legacy compact headers reject a leading zero digit on multi-digit bodies.
// The same ending with that reserved digit identifies stream format v1.
function isLegacyStream(payload) {
  return typeof payload === "string" && payload.length >= 3 && payload[0] === "A" && FRAME_ENDINGS.includes(payload.at(-1));
}

export function isStreamPayload(payload) {
  return isLegacyStream(payload) || isDenseStreamFragment(payload);
}

function primaryStreamFrame(packed, endings) {
  return "A" + encodeRadixInteger(packed, WIRE_ALPHABET) + endings[0];
}

export function isSpareStreamAlternate(payload) {
  // The token stream's alternate alphabet is valid only when its primary
  // spelling is unshareable. Its decoder also rejects a leading body zero.
  if (payload[1] === WIRE_ALPHABET[0]) return true;
  const packed = decodeRadixInteger(payload.slice(1, -1), FALLBACK_ALPHABET);
  return isShareableCompact(primaryStreamFrame(packed, STREAM_ENDINGS));
}

function legacyFrame(packed, endings) {
  const payload = primaryStreamFrame(packed, endings);
  if (isShareableCompact(payload)) return payload;
  // Without ampersand or colon, the fragment cannot contain an HTML entity or
  // a browser text-fragment directive.
  return "A" + encodeRadixInteger(packed, FALLBACK_ALPHABET) + endings[1];
}

function frame(packed, format, maxLength) {
  const legacy = legacyFrame(packed, ENDING_PAIRS[format]);
  const dense = encodeDenseStreamFragment(packed << 1n, format, Math.min(maxLength, legacy.length - 1));
  return dense ?? (legacy.length <= maxLength ? legacy : null);
}

function denseBitBudget(maxLength) {
  // Reserve one character and allow for the binary prefix flag and three codecs.
  // The exact rank check also accounts for the required punctuation digit.
  return Math.ceil((maxLength - 1) * BITS_PER_DIGIT - Math.log2(6));
}

function packStream(text, secure, maxBits, planner = plan) {
  if (maxBits < 2 || !/^[\x21-\x7e]+$/.test(text)) return null;
  const bits = encodeArithmeticWithResolver(planner(text, secure), streamResolver(text.length + (secure ? 8 : 7)).model, maxBits);
  if (!bits) return null;
  // A leading one preserves zeroes at the beginning of the arithmetic stream.
  let packed = 1n;
  for (let start = 0; start < bits.length; start += 24) {
    const end = Math.min(start + 24, bits.length);
    let block = 0;
    for (let i = start; i < end; i++) block = block * 2 + bits[i];
    packed = (packed << BigInt(end - start)) | BigInt(block);
  }
  return packed;
}

export function encodeStream(url, maxLength = Infinity) {
  if (maxLength < 3) return null;
  const text = url.href.slice(url.protocol.length + 2);
  const packed = packStream(text, url.protocol === "https:", denseBitBudget(maxLength));
  return packed ? frame(packed, STREAM_FORMAT, maxLength) : null;
}

export function encodeStatisticalUrl(url, adaptive, maxLength = Infinity) {
  if (maxLength < 3) return null;
  const maxBits = denseBitBudget(maxLength) - 1;
  const body = encodeSuffix(url.href.slice(url.protocol.length + 2), adaptive, 8, maxBits);
  if (!body) return null;
  return frame((decodeRadixInteger(body) << 1n) | BigInt(url.protocol === "https:"), adaptive ? ADAPTIVE_FORMAT : FIXED_FORMAT, maxLength);
}

export function encodePrefixedUrl(url, maxLength = Infinity) {
  if (url.protocol !== "https:" || maxLength < 3) return null;
  const text = url.href.slice(8);
  let best = null;
  const tryPack = (body, prefixIndex, format) => {
    if (!body) return;
    const rank = ((body * PREFIX_RADIX + BigInt(prefixIndex)) << 1n) | 1n;
    const payload = encodeDenseStreamFragment(rank, format, maxLength);
    if (payload) {
      best = payload;
      maxLength = payload.length - 1;
    }
  };
  const bitBudget = () => denseBitBudget(maxLength) - Math.log2(URL_PREFIXES.length);
  for (const [index, prefix] of URL_PREFIXES.entries()) {
    if (!text.startsWith(prefix)) continue;
    const literal = text.slice(prefix.length);
    const tail = index < SWAPPED_PREFIX_START ? literal : swapWordSeparators(literal);
    if (!tail || (index >= SWAPPED_PREFIX_START && tail === literal)) continue;

    tryPack(packStream(tail, true, bitBudget()), index, STREAM_FORMAT);
    for (const adaptive of [false, true]) {
      const body = encodeSuffix(tail, adaptive, 1, bitBudget());
      if (body) tryPack(decodeRadixInteger(body), index, adaptive ? ADAPTIVE_FORMAT : FIXED_FORMAT);
    }
  }
  return best;
}

function decodeLegacyFrame(payload, maxCharacters) {
  if (!isLegacyStream(payload) || payload.length > maxCharacters || payload[1] === "A" || !isShareableCompact(payload)) {
    throw new Error("Invalid URL stream frame");
  }
  const ending = payload.at(-1);
  const format = ENDING_PAIRS.findIndex(pair => pair.includes(ending));
  const endings = ENDING_PAIRS[format];
  const fallback = endings[1] === ending;
  const alphabet = fallback ? FALLBACK_ALPHABET : WIRE_ALPHABET;
  const packed = decodeRadixInteger(payload.slice(1, -1), alphabet);
  if (fallback && isShareableCompact(primaryStreamFrame(packed, endings))) {
    throw new Error("Noncanonical stream frame");
  }
  return { packed, format };
}

function unpackStream(packed, maxUrlBytes) {
  if (!packed) throw new Error("Missing stream marker");
  const binary = packed.toString(2);
  const bits = Uint8Array.from(binary.slice(1), bit => Number(bit));
  const resolver = streamResolver(maxUrlBytes);
  // Each decoded symbol uses a nonzero interval. Expanded copies are bounded
  // separately, and a valid stream ends with a canonical arithmetic terminator.
  decodeArithmeticWithResolver(bits, 2 * maxUrlBytes + 2, resolver.model, SUFFIX_END);
  return resolver.url();
}

export function decodeStream(payload, maxCharacters, maxUrlBytes) {
  const dense = isDenseStreamFragment(payload);
  let { packed, format } = dense ? decodeDenseStreamFragment(payload, maxCharacters) : decodeLegacyFrame(payload, maxCharacters);
  const prefixed = dense && (packed & 1n) === 1n;
  if (dense) packed >>= 1n;
  if (prefixed) {
    const prefixIndex = Number(packed % PREFIX_RADIX);
    const prefix = URL_PREFIXES[prefixIndex];
    const body = packed / PREFIX_RADIX;
    let tail;
    if (format === STREAM_FORMAT) {
      const decoded = unpackStream(body, maxUrlBytes - prefix.length);
      if (!decoded.startsWith("https://")) throw new Error("Invalid stream prefix scheme");
      tail = decoded.slice(8);
    } else tail = decodeSuffix(encodeRadixInteger(body), format === ADAPTIVE_FORMAT, 1);
    if (!tail || 8 + prefix.length + tail.length > maxUrlBytes) throw new Error("Stream URL limit exceeded");
    const original = prefixIndex < SWAPPED_PREFIX_START ? tail : swapWordSeparators(tail);
    if (prefixIndex >= SWAPPED_PREFIX_START && original === tail) throw new Error("Noncanonical title separators");
    return "https://" + prefix + original;
  }
  if (format === STREAM_FORMAT) return unpackStream(packed, maxUrlBytes);
  const scheme = packed & 1n ? "https://" : "http://";
  const text = decodeSuffix(encodeRadixInteger(packed >> 1n), format === ADAPTIVE_FORMAT);
  if (scheme.length + text.length > maxUrlBytes) throw new Error("Stream URL limit exceeded");
  return scheme + text;
}

// The decoder updates its context with the reconstructed text, independently
// of token boundaries. This lets us price every possible cut from right to left.
const MAX_PLANNED_LENGTH = 512;
const fieldCosts = Float64Array.from({ length: MAX_PLANNED_LENGTH + 1 }, (_, i) => integerCost(i));
const packedBits = PACKED_ALPHABETS.map(alphabet => Math.log2(alphabet.length));

function planCuts(text, secure) {
  const { previous } = findRepeats(text);
  const histories = new Uint32Array(text.length);
  let history = INITIAL_HISTORY;
  for (let i = 0; i < text.length; i++) {
    histories[i] = history;
    history = updateHistory(history, text.charCodeAt(i));
  }

  const costs = new Float64Array(text.length + 1);
  const choices = new Array(text.length);
  const ends = PACKED_ALPHABETS.map(() => text.length);

  for (let i = text.length - 1; i >= 0; i--) {
    const model = tokenModel(histories[i]);
    costs[i] = symbolCost(model, text.charCodeAt(i) - LITERAL_OFFSET) + costs[i + 1];
    for (const { word, index } of wordsByInitial.get(text[i]) ?? []) {
      if (!text.startsWith(word, i)) continue;
      const cost = symbolCost(model, DICTIONARY) + Math.log2(WORDS.length) + costs[i + word.length];
      if (cost < costs[i]) {
        costs[i] = cost;
        choices[i] = { token: DICTIONARY, length: word.length, index };
      }
    }

    // More distant copies can only cost more for a length already considered.
    let longest = 3;
    for (let match = previous[i]; match >= 0; match = previous[match]) {
      let length = 4;
      while (i + length < text.length && text[i + length] === text[match + length]) length++;
      if (length <= longest) continue;
      const distance = i - match - 1;
      const header = symbolCost(model, COPY) + fieldCosts[distance];
      for (let count = longest + 1; count <= length; count++) {
        const cost = header + fieldCosts[count - 4] + costs[i + count];
        if (cost < costs[i]) {
          costs[i] = cost;
          choices[i] = { token: COPY, length: count, distance };
        }
      }
      longest = length;
      if (i + length === text.length) break;
    }

    for (let kind = 0; kind < PACKED_ALPHABETS.length; kind++) {
      const alphabet = PACKED_ALPHABETS[kind];
      if (!alphabet.includes(text[i])) ends[kind] = i;
      const available = ends[kind] - i;
      if (available < 6) continue;
      const header = symbolCost(model, FIRST_PACKED + kind);
      const bits = packedBits[kind];
      for (let count = 6; count <= available; count++) {
        const cost = header + fieldCosts[count - 6] + bits * count + costs[i + count];
        if (cost < costs[i]) {
          costs[i] = cost;
          choices[i] = { token: FIRST_PACKED + kind, length: count };
        }
      }
    }
  }

  const tokens = [Number(secure)];
  for (let i = 0; i < text.length;) {
    const choice = choices[i];
    if (!choice) {
      tokens.push(text.charCodeAt(i++) - LITERAL_OFFSET);
      continue;
    }
    const { token, length } = choice;
    tokens.push(token);
    if (token === DICTIONARY) tokens.push(choice.index);
    else if (token === COPY) {
      addInteger(tokens, choice.distance);
      addInteger(tokens, length - 4);
    } else {
      addInteger(tokens, length - 6);
      const alphabet = PACKED_ALPHABETS[token - FIRST_PACKED];
      for (let j = i; j < i + length; j++) tokens.push(alphabet.indexOf(text[j]));
    }
    i += length;
  }
  tokens.push(SUFFIX_END);
  return tokens;
}

// Some autolink parsers stop at repeated punctuation or an apostrophe
// followed by punctuation. Keep the existing winner in those cases.
function shareablePlan(payload) {
  return payload && !/\?\?|\.\.|'[^a-zA-Z0-9-]/.test(payload) ? payload : null;
}

export function encodePlannedStream(url, maxLength) {
  if (maxLength < 3 || url.href.length > MAX_PLANNED_LENGTH) return null;
  const secure = url.protocol === "https:";
  const text = url.href.slice(url.protocol.length + 2);
  const packed = packStream(text, secure, denseBitBudget(maxLength), planCuts);
  let best = packed ? shareablePlan(frame(packed, STREAM_FORMAT, maxLength)) : null;
  if (!secure) return best;
  for (const [index, prefix] of URL_PREFIXES.entries()) {
    if (!text.startsWith(prefix)) continue;
    const literal = text.slice(prefix.length);
    const tail = index < SWAPPED_PREFIX_START ? literal : swapWordSeparators(literal);
    if (!tail || (index >= SWAPPED_PREFIX_START && tail === literal)) continue;
    const limit = best ? best.length - 1 : maxLength;
    const body = packStream(tail, true, denseBitBudget(limit) - Math.log2(URL_PREFIXES.length), planCuts);
    if (!body) continue;
    const rank = ((body * PREFIX_RADIX + BigInt(index)) << 1n) | 1n;
    best = shareablePlan(encodeDenseStreamFragment(rank, STREAM_FORMAT, limit)) ?? best;
  }
  return best;
}
