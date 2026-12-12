import { fitsDoublePair, encodeDoublePair, decodeDoublePair } from "./double-pair.js";
import { fitsWide, fitsForward, isMixed, encodeMixed, decodeMixed, encodeForward, decodeForward, isForward, encodeWideBody, decodeWideBody, isWideBody } from "./compact-fragment.js";
import { pushIntegerSymbol, popIntegerSymbol } from "./integer-url-codec.js";
import { profileDistribution as model } from "./integer-url-model.js";
import { resolveForward } from "./dense-model.js";
import { resolveDense, hostList, routeList, pathWords } from "./dense-model.js";
import { BASE64URL_ALPHABET } from "./output-encoding.js";
import dictionary from "./url-dictionary-v1.json" with { type: "json" };
import query from "./structured-query-model-v1.json" with { type: "json" };

const COMPACT_HISTORY_START = 94 * ((128 ** 7 - 1) / 127);
const advanceCompactHistory = (history, code) => history % (128 ** 6) * 128 + code;

// In the first block spread the slots in order of (occurrence + 1) / frequency.
// Standard contiguous slots can waste most of the first 12 bits on a single letter.
// Ties go to the lower symbol. All later blocks retain normal rANS ordering.
function push(state, symbol, m) {
  const f = m.frequencies[symbol];
  if (state >= f || m === scheme) return pushIntegerSymbol(state, symbol, m);
  if (m === wordModel) return BigInt(wordSlots.forward[m.starts[symbol] + Number(state)]);
  if (m === sizes) return BigInt(sizeSlots.forward[m.starts[symbol] + Number(state)]);
  const k = Number(state) + 1;
  let rank = 0;
  for (let j = 0; j < m.frequencies.length; j++) {
    rank += Math.floor((k * m.frequencies[j] - Number(j > symbol)) / f);
  }
  return BigInt(rank);
}

function pop(state, m) {
  if (state > m.total || m === scheme) return popIntegerSymbol(state, m);
  if (m === wordModel || m === sizes) {
    const pos = (m === wordModel ? wordSlots : sizeSlots).inverse[Number(state) - 1];
    const symbol = m.symbolAt(pos);
    return { symbol, state: BigInt(pos - m.starts[symbol]) };
  }
  // Locate the fraction with this rank. Any two distinct fractions differ
  // by at least 1 / total^2. The grid and products are exact safe integers.
  let lo = 0, hi = m.total ** 2;
  const scale = hi;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    let count = 0;
    for (const f of m.frequencies) count += Math.floor(mid * f / scale);
    if (count < state) lo = mid;
    else hi = mid;
  }
  let remaining = Number(state);
  for (const f of m.frequencies) remaining -= Math.floor(lo * f / scale);
  for (let symbol = 0; symbol < m.frequencies.length; symbol++) {
    const f = m.frequencies[symbol], prev = Math.floor(lo * f / scale);
    if (prev < Math.floor(hi * f / scale) && --remaining === 0) return { state: BigInt(prev), symbol };
  }
  throw new Error("Invalid initial rank");
}

const MAX = 1024;
const alphabets = [BASE64URL_ALPHABET, "abcdefghijklmnopqrstuvwxyz0123456789-_",
  "0123456789abcdef", "0123456789ABCDEF", "0123456789", "abcdefghijklmnopqrstuvwxyz",
  BASE64URL_ALPHABET + "/", BASE64URL_ALPHABET + "=&"];
// Frozen union of the original stream and core dictionaries.
const common = [
  "www.", "example.com/", "github.com/", "en.wikipedia.org/wiki/", "www.google.com/", "www.youtube.com/",
  "news.ycombinator.com/", "reddit.com/", "docs.example.com/", "api.example.com/", "shop.example.com/", ".com/",
  ".org/", ".net/", ".co.uk/", ".github.io/", ".gov/", ".edu/",
  "/blob/main/", "/commit/", "/pull/", "/issues/", "/releases/", "/wiki/",
  "/articles/", "/products/", "/organizations/", "/resources/", "/images/", "/events/",
  "/archive/", "/users/", ".html", ".aspx", "search?q=", "watch?v=",
  "redirect_uri=", "client_id=", "X-Amz-Signature=", "X-Amz-Credential=", "utm_source=", "utm_medium=",
  "utm_campaign=", "utm_content=", "X-Signature=", "X-Expires=", "X-Credential=", "&source=",
  "&page=", "&limit=", "&language=", "&locale=", "#comments", "https%3A%2F%2F",
  "http%3A%2F%2F", ".com", ".org", ".net", ".io", ".co",
  ".dev", ".app", "github", "youtube", "google", "maps.",
  "example", "reddit", "amazon", "/watch", "/search", "/user/",
  "/blob/", "/tree/", "/releases", "/actions", "utm_term=", "?q=",
  "&list=", "&v=", "?v=", "fbclid=", "gclid=", "%20",
  "%2F", "%3A", "index.html", "api/", "docs/", "download/",
  "https%3A", "redirect", "callback", "page=", "limit=", "offset=",
  "lang=", "locale=", "ref=", "id=", "sort=", "filter=",
  "format=", "token=", "session=", "category=", "profile", "status="
];
// Additional generic web terms. Keep order frozen together with the v1 sources.
const webTerms = `
www. blog. blogs. api. docs. static. store. shop. mail. cdn. images. assets. support. help. secure. account.
.com/ .org/ .net/ .info/ .blog/ .app/ .dev/ .io/ .ai/ .news/ .me/ .us/ .uk/ .de/ .fr/ .jp/ .it/ .br/
.com.br/ .com.au/ .co.uk/ .xyz/ .site/ .cloud/ .online/ .tech/ .technology/ .network/ .services/ .systems/
blog post posts article articles archive archives stories story newsletter press news publishing media
research science update release version changelog announcement report analysis introduction tutorial
guide documentation overview examples reference getting-started installation download downloads
about contact projects project product category catalog details section comments reply search results
history gallery photo video watch channel embed shorts playlist share feature mobile web index home
file files document docs edit view public private raw source code issue issues pull merge request
commit commits branch tree master main repository repositories build development developer software
system systems service services server client open design architecture performance computer computing
database storage cloud network internet browser extension application applications programming program
engineering language library package security privacy policy terms user users account settings login
signup password auth oauth authorize callback session token access refresh state redirect return response
signature expires credential signed timestamp nonce scope grant_type response_type access_token
width height quality format image images assets static content uploads original thumb thumbnail
data query value values filter filters page start end date time calendar events order sort limit offset
price color size brand products store order orders item items shop shopping cart payment tracking
campaign source medium message email title description link links address location maps latitude longitude
example github gitlab bitbucket wikipedia stackoverflow amazon google youtube facebook instagram twitter
https http html json xml yaml jpeg webp avif download .html .htm .php .pdf .png .jpg .svg .css .json
%3A%2F%2F %3D %26 %3F %23 %25 xn-- sobre contato produto produtos noticias artigos busca pagina
`.trim().split(/\s+/);
const preferred = [...new Set([...common, ...webTerms])];
const words = [...new Set([...preferred, ...pathWords, ...dictionary.words.map(([w]) => w),
  ...query.keys.map(([k]) => k + "="), ...dictionary.routes.map(route => route.replace(/^https:\/\//, ""))])];
const byEnd = new Map();
const tailKey = word => word.slice(-2);
for (const [index, word] of words.entries()) {
  if (!byEnd.has(tailKey(word))) byEnd.set(tailKey(word), []);
  byEnd.get(tailKey(word)).push(index);
}
const reversedWords = words.map(word => [...word].reverse().join(""));
const reversedIndex = new Map();
for (const [i, word] of reversedWords.entries()) {
  if (!reversedIndex.has(tailKey(word))) reversedIndex.set(tailKey(word), []);
  reversedIndex.get(tailKey(word)).push(i);
}
const wordModel = model(words.map((_, i) => i < common.length ? 32 : i < preferred.length ? 10 : 1));
// The word table is large. Sort its first block just once instead of
// rescanning the entire vocabulary for each small state.
function makeSlots(m) {
  const ratio = new Float64Array(m.total);
  for (let s = 0; s < m.starts.length; s++) {
    for (let i = 0; i < m.frequencies[s]; i++) ratio[m.starts[s] + i] = (i + 1) / m.frequencies[s];
  }
  const inverse = Uint32Array.from({ length: m.total }, (_, i) => i);
  inverse.sort((a,b) => ratio[a] - ratio[b] || a - b);
  const forward = new Uint32Array(m.total);
  inverse.forEach((v,i) => { forward[v] = i + 1; });
  return { forward, inverse };
}
const wordSlots = makeSlots(wordModel);
// Terminal tokens represent an authority or a static route. A token can only
// start at the beginning of the text, so its index needs no length or stop bit.
const starts = [
  "github.com/", "www.youtube.com/watch?v=", "youtu.be/", "en.wikipedia.org/wiki/",
  "www.google.com/search?q=", "www.google.com/maps/", "maps.google.com/?q=",
  "www.youtube.com/shorts/", "news.ycombinator.com/item?id=", "developer.mozilla.org/",
  "x.com/", "www.amazon.com/dp/", "www.reddit.com/r/", "play.google.com/store/apps/details?id=",
  "docs.google.com/document/d/", "docs.google.com/spreadsheets/d/", "drive.google.com/file/d/",
  "example.com/", "api.example.com/", "docs.example.com/", "shop.example.com/"
];
const prefixes = [...new Set([...hostList.slice(0, 40).map(h => h + "/"), ...starts, ...routeList.slice(0, 100),
  ...dictionary.routes.map(s => s.replace(/^https:\/\//, "")), ...hostList.map(h => h + "/"), ...routeList])];
// Interleave terminal prefixes into the first integer slots. A prefix is
// the last token on decode, so its slot needs no length or separate opcode.
const countHosts = BigInt(prefixes.length), room = countHosts * 3n;
const byHost = new Map();
for (const [i, prefix] of prefixes.entries()) {
  const host = prefix.split("/")[0];
  if (!byHost.has(host)) byHost.set(host, []);
  byHost.get(host).push({ prefix, index: BigInt(i) });
}
const scheme = model([15, 1]);
const sizes = model(Array.from({ length: MAX }, (_, i) => 1 + Math.round(30000 / (i + 8) ** 2)));
const sizeSlots = makeSlots(sizes);
const WORD = 94, COPY = 95, IP = 96, ESCAPED = 97, RUN = 98;
// Literal uppercase escapes are byte tokens. Mixed spelling stays exact via literals.
const escapes = /(?:%[0-9A-F]{2}){2,}/g;
const ip = /^\d+\.\d+\.\d+\.\d+$/;
const caches = [new WeakMap(), new WeakMap()];
function tokens(context, trained) {
  const cache = caches[Number(trained)];
  let m = cache.get(context);
  if (!m) {
    const extra = trained ? [13, 9, 1, 4, 10, 4, 6, 2, 7, 3, 1, 1] :
      [110, 50, 2, 18, 64, 22, 20, 10, 32, 16, 6, 6];
    m = model([...context.frequencies, ...extra]);
    cache.set(context, m);
  }
  return m;
}

// Flatten the distribution with weights proportional to frequency^(2/3).
// Rounded cube roots are separated from half-integers here: the radicands
// are integers below 2^37, and the maximum root is 4096.
const weights = Uint16Array.from({ length: 4097 }, (_, f) => Math.round(Math.cbrt(f * f * 4096)));
const softened = new WeakMap();
function resolveSoft(history) {
  const base = resolveDense(history);
  let result = softened.get(base);
  if (!result) {
    const total = base.frequencies.reduce((sum, f) => sum + weights[f], 0);
    let cumulative = 0, previous = 0;
    const frequencies = base.frequencies.map(f => {
      cumulative += weights[f];
      const end = Math.round(cumulative * 4096 / total);
      const n = Math.max(1, end - previous);
      previous = end;
      return n;
    });
    result = model(frequencies);
    softened.set(base, result);
  }
  return result;
}

function category(code) {
  if (code >= 97 && code <= 122) return 1;
  if (code >= 65 && code <= 90) return 2;
  if (code >= 48 && code <= 57) return 3;
  return 0;
}

// Build the token choices once per direction. The three reverse models
// see the same matches and boundaries, but assign them different costs.
function prepare(text, host, forward) {
  const indexByEnd = forward ? reversedIndex : byEnd;
  const known = new Map();
  if (!forward) {
    for (const { prefix, index } of byHost.get(text.slice(0, text.indexOf("/"))) ?? []) {
      if (text.startsWith(prefix)) known.set(prefix.length, 4n * (index + 1n));
    }
  }
  const bytes = new Map();
  if (!forward) {
    for (const match of text.matchAll(escapes)) {
      const hex = match[0].replaceAll("%", "");
      bytes.set(match.index + match[0].length, { start: match.index, n: hex.length / 2, data: BigInt("0x" + hex) });
    }
  }
  const context = new Float64Array(text.length + 1);
  const boundary = new Uint8Array(text.length + 1);
  const transition = new Uint8Array(text.length + 1);
  let history = COMPACT_HISTORY_START;
  const repeats = new Map(), next = new Uint16Array(text.length + 1);
  const matches = [];
  for (let i = text.length; i > 0; i--) {
    context[i] = history;
    const c = text.charCodeAt(i - 1);
    history = advanceCompactHistory(history, c);
    const left = category(c), right = category(text.charCodeAt(i));
    boundary[i] = !left || !right;
    transition[i] = left !== right;
    if (i >= 4) {
      const key = text.slice(i - 4, i);
      next[i] = repeats.get(key) ?? 0;
      repeats.set(key, i);
    }
    const group = indexByEnd.get(text.slice(Math.max(0, i - 2), i));
    if (group) {
      for (const index of group) {
        const word = (forward ? reversedWords : words)[index];
        if (text.endsWith(word, i)) (matches[i] ??= []).push(index);
      }
    }
  }
  const runs = !forward && text.length <= 256 ? [] : null;
  return { text, host, forward, known, bytes, context, boundary, transition, matches, next, runs };
}

// Cache only within one URL. Long inputs skip the cache to bound memory
// even when a run crosses hundreds of separators.
function runChoices(input, i, expanded) {
  const { text, boundary, transition, runs } = input;
  if (runs?.[i]) return runs[i];
  const choices = [];
  for (let kind = 0; kind < alphabets.length; kind++) {
    const alphabet = alphabets[kind], radix = BigInt(alphabet.length);
    const multi = kind >= 6;
    if (multi && i < (expanded ? 8 : 32)) continue;
    const full = i === text.length || !alphabet.includes(text[i]);
    if (!full && (!boundary[i] || kind < 2 || multi)) continue;
    let value = 0n, scale = 1n;
    for (let j = i - 1; j >= 0; j--) {
      const digit = alphabet.indexOf(text[j]);
      if (digit < 0) break;
      value += BigInt(digit) * scale;
      scale *= radix;
      if (i - j < 4) continue;
      const inside = j && alphabet.includes(text[j - 1]);
      const original = (!multi || i >= 32) && (!inside || (!multi && boundary[j]));
      if (!original && (!expanded || (inside && (multi || i - j > 32) && !boundary[j] && !transition[j]))) continue;
      choices.push({ j, kind, value, scale, original });
    }
  }
  if (runs && expanded) runs[i] = choices;
  return choices;
}



// Every push increases its input. If even the lower bound for encoding a
// run can't improve the current best, skip its two integer divisions.
function plan(input, trained, expanded, soft) {
  const { text, host, forward, known, bytes, context, matches, next } = input;
  const resolve = soft ? resolveSoft : forward ? resolveForward : resolveDense;
  const dp = [0n];

  for (let i = 1; i <= text.length; i++) {
    const m = tokens(resolve(context[i]), trained);
    let best = push(dp[i - 1], text.charCodeAt(i - 1) - 33, m);
    if (bytes.has(i)) {
      const {start, n, data} = bytes.get(i);
      const packed = (dp[start] << BigInt(8 * n)) | data;
      const state = push(push(packed, n - 2, sizes), ESCAPED, m);
      if (state < best) best = state;
    }
    if (i === host.length && ip.test(host)) {
      const field = host.split(".").reduce((v, s) => v * 256n + BigInt(s), 0n);
      const state = push(field, IP, m);
      if (state < best) best = state;
    }
    if (matches[i]) for (const index of matches[i]) {
      const word = (forward ? reversedWords : words)[index];
      const state = push(push(dp[i - word.length], index, wordModel), WORD, m);
      if (state < best) best = state;
    }
    let longest = 3;
    let attempts = 0;
    for (let j = next[i]; j && attempts++ < 12; j = next[j]) {
      let n = 4;
      while (n < i && text[i - n - 1] === text[j - n - 1]) n++;
      for (let count = longest + 1; count <= n; count++) {
        if (count > (expanded ? 16 : 8)) count = n;
        const state = push(push(push(dp[i - count], count - 4, sizes), j - i - 1, sizes), COPY, m);
        if (state < best) best = state;
      }
      longest = Math.max(longest, n);
      if (longest === i) break;
    }
    if (i >= 4) for (const run of runChoices(input, i, expanded)) {
      if (!expanded && !run.original) continue;
      const packed = dp[run.j] * run.scale + run.value;
      if (packed >= best) continue;
      const state = push(push(packed, i - run.j - 4, sizes), RUN + run.kind, m);
      if (state < best) best = state;
    }
    if (forward) { dp.push(best); continue; }
    best += best <= room ? (best - 1n) / 3n : countHosts;
    if (known.has(i)) {
      const field = known.get(i);
      if (field < best) best = field;
    }
    dp.push(best);
  }
  return dp.at(-1);
}

function eligible(url) {
  return (url.protocol === "http:" || url.protocol === "https:") && url.href.length <= MAX &&
    /^[\x21-\x7e]+$/.test(url.href) && !url.username && !url.password;
}

export function encodeDenseRank(url, trained = true, forward = false) {
  if (!eligible(url)) return null;
  const text = url.href.slice(url.protocol.length + 2);
  const state = plan(prepare(forward ? [...text].reverse().join("") : text, forward ? "" : url.hostname, forward), trained, false, false);
  return push(state, Number(url.protocol === "http:"), scheme);
}

export function decodeDenseRank(state, maxBytes, trained = true, forward = false, soft = false) {
  const resolve = soft ? resolveSoft : forward ? resolveForward : resolveDense;
  function read(m) {
    if (!state) throw new Error("Missing dense field");
    const result = pop(state, m);
    state = result.state;
    return result.symbol;
  }
  const prefix = read(scheme) ? "http://" : "https://";
  const limit = Math.min(maxBytes, MAX) - prefix.length;
  let history = COMPACT_HISTORY_START, reversed = "";
  function emit(c) {
    if (reversed.length >= limit) throw new Error("Dense output too long");
    reversed += c;
    history = advanceCompactHistory(history, c.charCodeAt(0));
  }
  while (state) {
    if (!forward && state <= 4n * countHosts && state % 4n === 0n) {
      const host = prefixes[Number(state / 4n - 1n)];
      for (let i = host.length - 1; i >= 0; i--) emit(host[i]);
      break;
    }
    if (!forward) state -= state <= 4n * countHosts ? state / 4n : countHosts;
    const token = read(tokens(resolve(history), trained));
    if (token < WORD) emit(String.fromCharCode(token + 33));
    else if (token === WORD) {
      const word = (forward ? reversedWords : words)[read(wordModel)];
      for (let i = word.length - 1; i >= 0; i--) emit(word[i]);
    } else if (token === COPY) {
      const distance = read(sizes) + 1, count = read(sizes) + 4;
      if (distance > reversed.length) throw new Error("Invalid dense copy");
      for (let i = 0; i < count; i++) emit(reversed.at(-distance));
    } else if (forward && (token === IP || token === ESCAPED)) {
      throw new Error("Unexpected forward token");
    } else if (token === ESCAPED) {
      const n = read(sizes) + 2;
      if (reversed.length + 3 * n > limit) throw new Error("Dense escape limit");
      const hex = "0123456789ABCDEF";
      for (let i = 0; i < n; i++) {
        emit(hex[Number(state & 15n)]);
        emit(hex[Number((state >> 4n) & 15n)]);
        emit("%");
        state >>= 8n;
      }
    } else if (token === IP) {
      if (state >= 2n ** 32n) throw new Error("Invalid IPv4 rank");
      for (let i = 0; i < 4; i++) {
        if (i) emit(".");
        for (const c of [...String(state & 255n)].reverse()) emit(c);
        state >>= 8n;
      }
    } else {
      const alphabet = alphabets[token - RUN], radix = BigInt(alphabet.length);
      const count = read(sizes) + 4;
      for (let i = 0; i < count; i++) {
        emit(alphabet[Number(state % radix)]);
        state /= radix;
      }
    }
  }
  if (!reversed) throw new Error("Missing dense host");
  return prefix + (forward ? reversed : [...reversed].reverse().join(""));
}

// Give the primary prior 15 of every 16 ranks, with the remaining slot
// for the generic prior. Double pairs are an alternative spelling when
// the dense form is unshareable or uses more characters.
export function encodeDense(url, limit = 802, primaryOnly = false) {
  if (limit < 2 || !eligible(url)) return null;
  const text = url.href.slice(url.protocol.length + 2);
  const input = prepare(text, url.hostname, false);
  const protocol = Number(url.protocol === "http:");
  const rank = (data, trained, expanded, soft = false) =>
    push(plan(data, trained, expanded, soft), protocol, scheme);
  let best = null;
  function offer(encode, value) {
    const candidate = encode(value, best ? best.length - 1 : limit);
    if (candidate) best = candidate;
    return candidate;
  }
  function reverse(trained) {
    const value = rank(input, trained, !primaryOnly);
    const wide = n => trained ? n + n / 15n : n * 16n + 15n;
    const paired = n => n * 2n + BigInt(!trained);
    const wideResult = offer(encodeWideBody, wide(value));
    const pairResult = offer(encodeDoublePair, paired(value));
    // A lower rank never takes more digits. A previous plan can only
    // win if the shorter spelling was rejected by the sharing filter.
    if (!primaryOnly && ((!wideResult && fitsWide(wide(value), best ? best.length - 1 : limit)) ||
        (!pairResult && fitsDoublePair(paired(value), best ? best.length - 1 : limit)))) {
      const original = rank(input, trained, false);
      if (original !== value) {
        if (!wideResult) offer(encodeWideBody, wide(original));
        if (!pairResult) offer(encodeDoublePair, paired(original));
      }
    }
  }
  reverse(true);
  if (!primaryOnly && (!best || best.length > 2)) {
    reverse(false);
    const data = prepare([...text].reverse().join(""), "", true);
    const value = rank(data, true, true);
    if (!offer(encodeForward, value) && fitsForward(value, best ? best.length - 1 : limit)) {
      offer(encodeForward, rank(data, true, false));
    }
    offer(encodeMixed, rank(input, true, true, true));
  }
  return best;
}

export const isDense = text => typeof text === "string" &&
  (isMixed(text) || isWideBody(text) || text.indexOf("(") !== text.lastIndexOf("("));

export function decodeDense(text, maxCharacters, maxBytes) {
  if (text.length > Math.min(802, maxCharacters)) throw new Error("Dense frame too long");
  if (isMixed(text)) return decodeDenseRank(decodeMixed(text), maxBytes, true, false, true);
  if (isForward(text)) return decodeDenseRank(decodeForward(text), maxBytes, true, true);
  if (isWideBody(text)) {
    const rank = decodeWideBody(text);
    const generic = (rank & 15n) === 15n;
    return decodeDenseRank(generic ? rank / 16n : rank - rank / 16n, maxBytes, !generic);
  }
  const rank = decodeDoublePair(text);
  return decodeDenseRank(rank >> 1n, maxBytes, (rank & 1n) === 0n);
}
