import { COMPACT_FRAGMENT_MARKERS, SAFE_FRAGMENT_ALPHABET } from "./output-encoding.js";
import { isShareableCompact } from "./compact-fragment.js";

// Four parenthesis positions among all but the final alphanumeric digit.
// Both balanced layouts are valid. No existing frame has two pairs.
const digits = SAFE_FRAGMENT_ALPHABET + "." + COMPACT_FRAGMENT_MARKERS + ":";
const radix = BigInt(digits.length);
const layouts = ["()()", "(())"];
const maxLength = 802;
const safe = s => !/\.\.|\?\?/.test(s) && isShareableCompact(s);
function choose(n, k) {
  let value = 1;
  for (let i = 1; i <= k; i++) value = value * (n - i + 1) / i;
  return value;
}
const counts = [0n, 0n, 0n, 0n, 0n];
let bodies = 124n;
function capacity(n) {
  while (counts.length <= n) {
    counts.push(counts.at(-1) + bodies * BigInt(choose(counts.length - 1, 4)));
    bodies *= radix;
  }
  return counts[n] ?? 0n;
}

export function fitsDoublePair(rank, limit) {
  return rank >= 0n && rank < capacity(Math.min(limit, maxLength));
}

export function encodeDoublePair(rank, limit) {
  if (!fitsDoublePair(rank, limit)) return null;
  let length = 5;
  while (rank >= counts[length]) length++;
  rank -= counts[length - 1];
  const layout = layouts[Number(rank % 2n)];
  rank /= 2n;
  const combinations = BigInt(choose(length - 1, 4));
  let positions = Number(rank % combinations);
  rank /= combinations;
  let result = digits[Number(rank % 62n)];
  rank /= 62n;
  let k = 4;
  for (let i = length - 2; i >= 0; i--) {
    const skip = choose(i, k);
    if (k && positions >= skip) {
      positions -= skip;
      result = layout[--k] + result;
    } else {
      result = digits[Number(rank % radix)] + result;
      rank /= radix;
    }
  }
  return safe(result) ? result : null;
}

export function decodeDoublePair(text) {
  if (text.length < 5 || text.length > maxLength || !/[A-Za-z0-9]/.test(text.at(-1)) || !safe(text)) {
    throw new Error("Invalid double pair");
  }
  let rank = 0n, positions = 0, layout = "";
  for (let i = 0; i < text.length - 1; i++) {
    const c = text[i];
    if (c === "(" || c === ")") {
      if (layout.length === 4) throw new Error("Too many parentheses");
      layout += c;
      positions += choose(i, layout.length);
    } else {
      const digit = digits.indexOf(c);
      if (digit < 0) throw new Error("Invalid frame digit");
      rank = rank * radix + BigInt(digit);
    }
  }
  if (!layouts.includes(layout)) throw new Error("Invalid parenthesis order");
  rank = rank * 62n + BigInt(digits.indexOf(text.at(-1)));
  rank = rank * BigInt(choose(text.length - 1, 4)) + BigInt(positions);
  return capacity(text.length - 1) + rank * 2n + BigInt(layouts.indexOf(layout));
}
