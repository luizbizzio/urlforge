import { isShareableCompact } from "./compact-fragment.js";
import { COMPACT_FRAGMENT_MARKERS, SAFE_FRAGMENT_ALPHABET } from "./output-encoding.js";
import { markedRadixCapacity } from "./marked-radix.js";

const digits = SAFE_FRAGMENT_ALPHABET + "." + COMPACT_FRAGMENT_MARKERS + ":&";
const endings = digits.slice(0, 62);
const radix = BigInt(digits.length);
const maxLength = 802;
const triangular = n => n * (n + 1) / 2;

// Reserve the last character for an alphanumeric digit. With n other
// digits, insert '(' and ')' in gaps i <= j, including an empty pair.
// There are T(n+1) choices. Enumerate lengths first, then digits and gaps.
const counts = [0n, 0n, 0n];
let words = 62n;
function capacity(length) {
  while (counts.length <= length) {
    counts.push(counts.at(-1) + words * BigInt(triangular(counts.length - 2)));
    words *= radix;
  }
  return counts[length] ?? 0n;
}

export function frameCapacity(limit, allowPair) {
  const old = markedRadixCapacity(limit - 2);
  if (!allowPair) return old;
  const paired = (capacity(Math.min(limit, maxLength)) + 1n) / 2n;
  return paired > old ? paired : old;
}

const safe = text => !/\.\.|\?\?/.test(text) && isShareableCompact(text);

export function encodePair(rank, limit) {
  if (rank < 0n || rank >= capacity(Math.min(limit, maxLength))) return null;
  let length = 3;
  while (rank >= counts[length]) length++;
  rank -= counts[length - 1];
  const n = length - 3;
  const pairs = BigInt(triangular(n + 1));
  const position = Number(rank % pairs);
  const j = Math.floor((Math.sqrt(8 * position + 1) - 1) / 2);
  const i = position - triangular(j);
  rank /= pairs;
  const last = endings[Number(rank % 62n)];
  rank /= 62n;
  let body = "";
  for (let k = 0; k < n; k++) {
    body = digits[Number(rank % radix)] + body;
    rank /= radix;
  }
  const text = body.slice(0, i) + "(" + body.slice(i, j) + ")" + body.slice(j) + last;
  return safe(text) ? text : null;
}

export function decodePair(text) {
  if (text.length > maxLength || !/^[^()]*\([^()]*\)[^()]*[A-Za-z0-9]$/.test(text) || !safe(text)) {
    throw new Error("Invalid paired frame");
  }
  const i = text.indexOf("("), j = text.indexOf(")") - 1;
  let rank = 0n;
  for (const c of text.slice(0, -1)) {
    if (c === "(" || c === ")") continue;
    const digit = digits.indexOf(c);
    if (digit < 0) throw new Error("Invalid paired digit");
    rank = rank * radix + BigInt(digit);
  }
  rank = rank * 62n + BigInt(endings.indexOf(text.at(-1)));
  return capacity(text.length - 1) + rank * BigInt(triangular(text.length - 2)) + BigInt(triangular(j) + i);
}
