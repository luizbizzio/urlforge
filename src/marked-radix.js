import { COMPACT_FRAGMENT_MARKERS, SAFE_FRAGMENT_ALPHABET } from "./output-encoding.js";

const ALPHABET = SAFE_FRAGMENT_ALPHABET + "." + COMPACT_FRAGMENT_MARKERS + ":&";
const RADIX = BigInt(ALPHABET.length);
const BASE_RADIX = RADIX - 2n;
const markedDigit = digit => digit >= BASE_RADIX;

// Enumerate bodies by length and then lexicographically. Only bodies with
// ':' or '&' are used, so an older stream decoder rejects this alphabet.
const rows = [{ full: 1n, unmarked: 1n, before: 0n }];
function row(length) {
  while (rows.length <= length) {
    const { full, unmarked, before } = rows.at(-1);
    rows.push({ full: full * RADIX, unmarked: unmarked * BASE_RADIX, before: before + full - unmarked });
  }
  return rows[length];
}

export const markedRadixCapacity = length => row(Math.max(length, 0) + 1).before;

export function encodeMarkedRadix(rank, limit) {
  if (limit < 1 || rank < 0n || rank >= markedRadixCapacity(limit)) return null;
  let length = 1;
  while (rank >= row(length + 1).before) length++;
  rank -= row(length).before;
  let body = "";
  let marked = false;
  for (let remaining = length - 1; remaining >= 0; remaining--) {
    const { full, unmarked } = row(remaining);
    const block = full - unmarked;
    const beforeMark = BASE_RADIX * block;
    let digit;
    if (marked) {
      digit = rank / full;
      rank %= full;
    } else if (rank < beforeMark) {
      digit = rank / block;
      rank %= block;
    } else {
      rank -= beforeMark;
      digit = BASE_RADIX + rank / full;
      rank %= full;
      marked = true;
    }
    body += ALPHABET[Number(digit)];
  }
  return body;
}

export function decodeMarkedRadix(body) {
  let rank = row(body.length).before;
  let marked = false;
  for (let i = 0; i < body.length; i++) {
    const digit = BigInt(ALPHABET.indexOf(body[i]));
    if (digit < 0n) throw new Error("Invalid marked radix digit");
    const { full, unmarked } = row(body.length - 1 - i);
    const block = full - unmarked;
    if (marked) rank += digit * full;
    else if (!markedDigit(digit)) rank += digit * block;
    else {
      rank += BASE_RADIX * block + (digit - BASE_RADIX) * full;
      marked = true;
    }
  }
  if (!marked) throw new Error("Missing marked radix digit");
  return rank;
}
