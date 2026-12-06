import { encodePair, frameCapacity } from "./paired-frame.js";
import { encodeMarkedRadix } from "./marked-radix.js";
import { COMPACT_HISTORY_START, advanceCompactHistory, getContextModel } from "./compact-context-codec.js";
import { isShareableCompact } from "./compact-fragment.js";
import { SAFE_FRAGMENT_ALPHABET } from "./output-encoding.js";
import { profileDistribution } from "./integer-url-model.js";
import { popIntegerSymbol, pushIntegerSymbol } from "./integer-url-codec.js";
import { compress, decompress } from "../vendor/ha.mr/docs/compress.js";


const alphabet = [...SAFE_FRAGMENT_ALPHABET];
const radix = BigInt(alphabet.length);
const max = 512;


function rankHead(payload) {
  let rank = 0n;
  for (let i = payload.length - 1; i >= 0; i--) rank = rank * radix + BigInt(SAFE_FRAGMENT_ALPHABET.indexOf(payload[i]) + 1);
  return rank;
}

function readHead(rank) {
  let payload = "";
  while (rank) {
    rank--;
    payload += alphabet[Number(rank % radix)];
    rank /= radix;
    if (payload.length > max) throw new Error("Origin is too long");
  }
  return decompress(payload, alphabet);
}

// Frozen frequencies from the training corpus. The decoder uses this same table.
const lengths = profileDistribution([932,2,40,46,66,97,102,159,311,366,389,603,650,734,1061,999,1259,1386,1432,1549,1466,1422,1330,1256,1222,1146,1061,1037,883,920,821,846,877,820,756,639,661,589,585,504,510,487,497,476,446,452,430,453,441,400,369,245,277,296,319,301,230,259,252,252,225,251,202,209,213,229,239,199,223,199,239,203,193,220,180,196,200,179,152,163,161,161,152,151,136,132,138,117,113,116,108,100,103,120,109,112,106,81,95,93,99,80,82,56,63,40,59,42,53,29,33,32,36,36,34,30,19,22,27,23,27,19,17,22,16,23,26,21,18,21,29,25,22,17,37,15,25,38,26,26,20,15,31,36,21,16,31,26,20,16,16,14,17,11,11,14,17,20,16,13,16,24,19,14,12,16,18,15,12,13,11,15,8,11,11,13,13,12,7,7,4,7,9,12,5,10,10,10,12,10,10,14,16,18,11,17,5,17,16,14,13,14,10,14,15,25,15,12,12,16,12,12,6,6,11,10,14,11,12,12,11,18,15,10,11,11,6,9,10,14,9,11,16,8,11,18,3,7,10,12,6,8,6,5,10,11,8,10,9,9,8,9,6,11,5,9,10,9,6,13,4,11,10,8,8,13,10,3,11,6,3,6,2,6,7,22,10,6,10,10,6,5,7,4,6,3,3,4,4,2,5,7,4,6,5,7,4,5,2,6,5,3,2,2,2,1,2,2,1,6,3,3,3,4,4,2,1,6,2,2,1,2,5,3,2,1,4,3,2,1,1,2,2,1,2,1,3,3,1,1,1,1,3,1,3,3,5,3,4,2,2,2,6,4,1,2,1,2,2,3,3,1,2,3,1,2,1,1,2,1,3,1,1,1,10,2,1,3,1,2,1,1,1,2,1,1,1,2,1,2,1,1,1,2,10,1,2,1,3,1,2,1,2,1,1,2,6,1,1,1,1,1,1,4,1,1,2,1,2,1,2,2,3,1,1,1,1,6,1,2,4,2,2,1,2,2,1,5,2,3,2,1,1,2,1,1,1,1,1,2,1,1,2,1,1,1,1,1,1,1,1,6,1,1,1,4,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,2,1,1,2,4,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1]);

function encodeRank(url, boundary, lengthModel, maxRank) {
  const tail = url.href.slice(boundary);
  const given = lengthModel ? tail.length : 0;
  let head = url.href.slice(0, boundary);
  if (!head.startsWith(url.origin + "/")) return null;
  let payload;
  try {
    payload = compress(head, alphabet);
    if (!payload || new URL(decompress(payload, alphabet)).href !== head) return null;
  } catch { return null; }
  const resolve = getContextModel();
  let state = rankHead(payload);
  const context = new Float64Array(tail.length);
  let history = COMPACT_HISTORY_START;
  for (let i = tail.length - 1; i >= 0; i--) {
    context[i] = history;
    history = advanceCompactHistory(history, tail.charCodeAt(i));
  }
  const ceiling = (maxRank / BigInt(lengthModel.total) + 1n) * BigInt(lengthModel.frequencies[given]);
  for (let i = 0; i < tail.length; i++) {
    state = pushIntegerSymbol(state, tail.charCodeAt(i) - 33, resolve(context[i]));
    if (state >= ceiling) return null;
  }
  return pushIntegerSymbol(state, given, lengthModel);
}

export function encodeMixture(url, limit, allowPair = false) {
  if (limit < 3 || url.href.length > max || !/^[\x21-\x7e]+$/.test(url.href)) return null;
  const bodyLimit = Math.min(800, limit - 2);
  const capacity = frameCapacity(bodyLimit + 2, allowPair);
  const rank = encodeRank(url, url.origin.length + 1, lengths, capacity / 2n);
  if (rank === null) return null;
  const paired = allowPair && encodePair(rank * 4n + 3n, limit);
  if (paired) return paired;
  const body = encodeMarkedRadix(rank * 2n + 1n, bodyLimit);
  if (!body) return null;
  const payload = "A" + body + "&";
  return /\.\.|\?\?/.test(payload) || !isShareableCompact(payload) ? null : payload;
}

export function decodeRank(rank) {
  if (!rank) throw new Error("Missing joint rank");
  const resolve = getContextModel();
  const length = popIntegerSymbol(rank, lengths);
  let history = COMPACT_HISTORY_START, state = length.state;
  const chars = [];
  for (let i = 0; i < length.symbol; i++) {
    if (!state) throw new Error("Missing reverse URL tail");
    const next = popIntegerSymbol(state, resolve(history));
    const code = next.symbol + 33;
    chars.push(code);
    history = advanceCompactHistory(history, code);
    state = next.state;
  }
  const head = new URL(readHead(state)).href;
  const href = head + String.fromCharCode(...chars.reverse());
  if (href.length > max || new URL(href).href !== href) throw new Error("Invalid reconstructed URL");
  return href;
}
