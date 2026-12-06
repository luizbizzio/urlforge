import { COMPACT_FRAGMENT_MARKERS, SAFE_FRAGMENT_ALPHABET, decodeRadixInteger, encodeRadixInteger } from "./output-encoding.js";
import { decodeSuffix, encodeSuffix } from "./suffix-codec.js";

const ALPHABET = SAFE_FRAGMENT_ALPHABET + "." + COMPACT_FRAGMENT_MARKERS;
const BITS_PER_DIGIT = Math.log2(ALPHABET.length);
const PREFIX = "AA", SUFFIX = "/";
const FRAME = /^AA[A-Za-z0-9_~.!$*+,/;=?@-]+\/$/;

export const isRoutePayload = payload => typeof payload === "string" && payload.startsWith(PREFIX) && payload.endsWith(SUFFIX);

export function createRouteCodec(routes) {
  const radix = BigInt(routes.length);
  const selectorBits = Math.log2(2 * routes.length);
  const byOrigin = new Map();
  for (const [index, prefix] of routes.entries()) {
    const { origin } = new URL(prefix);
    if (!byOrigin.has(origin)) byOrigin.set(origin, []);
    byOrigin.get(origin).push({ index: BigInt(index), prefix });
  }
  for (const entries of byOrigin.values()) entries.sort((a, b) => b.prefix.length - a.prefix.length);

  function encode(url, limit) {
    const entries = byOrigin.get(url.origin);
    if (!entries || limit < 4) return null;
    let best = null;
    for (const { index, prefix } of entries) {
      if (!url.href.startsWith(prefix)) continue;
      const tail = url.href.slice(prefix.length);
      for (const adaptive of tail.length >= 16 ? [false, true] : [false]) {
        const maxBits = Math.floor((limit - 3) * BITS_PER_DIGIT - selectorBits);
        const encoded = tail ? encodeSuffix(tail, adaptive, 1, maxBits) : "";
        if (encoded === null) continue;
        const body = encoded ? decodeRadixInteger(encoded) : 0n;
        const rank = ((body * radix + index) << 1n) | BigInt(adaptive);
        const payload = PREFIX + encodeRadixInteger(rank, ALPHABET) + SUFFIX;
        if (payload.length <= limit) {
          best = payload;
          limit = payload.length - 1;
        }
      }
    }
    return best;
  }

  function decode(payload, maxCharacters, maxBytes) {
    if (payload.length > maxCharacters || !FRAME.test(payload) || (payload[2] === "A" && payload.length > 4)) {
      throw new Error("Invalid indexed URL frame");
    }
    let rank = decodeRadixInteger(payload.slice(2, -1), ALPHABET);
    const adaptive = Boolean(rank & 1n);
    rank >>= 1n;
    const prefix = routes[Number(rank % radix)];
    const body = rank / radix;
    if (!body && adaptive) throw new Error("Invalid indexed URL tail");
    const tail = body ? decodeSuffix(encodeRadixInteger(body), adaptive, 1) : "";
    if (prefix.length + tail.length > maxBytes) throw new Error("Indexed URL limit exceeded");
    return prefix + tail;
  }
  return { encode, decode };
}
