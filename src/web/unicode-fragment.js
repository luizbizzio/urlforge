import { META_LIMITS, MetaCodecError } from "../meta-codec.js";

// Wire order is fixed, even if the compressor later changes its alphabets.
const ASCII = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_~.!$*+,/;=?@&':()[]^{}|#";
const RADIX = BigInt(ASCII.length);
const MAX_DIGITS = Math.ceil(META_LIMITS.maxPayloadCharacters * Math.log2(ASCII.length) / 15);

// Three contiguous ranges supply 32,768 digits without a lookup table.
function codePoint(digit) {
  if (digit < 20992) return 0x4e00 + digit;
  if (digit < 27584) return 0x3400 + digit - 20992;
  return 0x20000 + digit - 27584;
}

function digitOf(cp) {
  if (cp >= 0x4e00 && cp <= 0x9fff) return cp - 0x4e00;
  if (cp >= 0x3400 && cp <= 0x4dbf) return cp - 0x3400 + 20992;
  if (cp >= 0x20000 && cp <= 0x2143f) return cp - 0x20000 + 27584;
  throw new MetaCodecError("INVALID_ALPHABET", "Invalid Unicode digit.");
}

// Bijective digits (1..base) preserve leading A's without a length header.
// Write the least significant 15-bit digit first.
export function encodeUnicodeFragment(payload) {
  if (payload.length > META_LIMITS.maxPayloadCharacters) throw new MetaCodecError("ENCODED_PAYLOAD_TOO_LARGE", "Payload too large.");
  let rank = 0n;
  for (const char of payload) {
    const digit = ASCII.indexOf(char);
    if (digit < 0) throw new MetaCodecError("INVALID_ALPHABET", "Invalid ASCII digit.");
    rank = rank * RADIX + BigInt(digit + 1);
  }
  let output = "";
  while (rank) {
    rank--;
    output += String.fromCodePoint(codePoint(Number(rank & 32767n)));
    rank >>= 15n;
  }
  return output;
}

export function decodeUnicodeFragment(fragment) {
  // location.hash can contain up to four escaped UTF-8 bytes per digit.
  const tooLarge = () => new MetaCodecError("PAYLOAD_TOO_LARGE", "Unicode payload too large.");
  if (fragment.length > MAX_DIGITS * 12) throw tooLarge();
  let digits;
  try { digits = Array.from(decodeURIComponent(fragment)); }
  catch { throw new MetaCodecError("INVALID_ALPHABET", "Invalid Unicode escape."); }
  if (digits.length > MAX_DIGITS) throw tooLarge();
  let rank = 0n;
  for (let i = digits.length - 1; i >= 0; i--) {
    rank = (rank << 15n) + BigInt(digitOf(digits[i].codePointAt(0)) + 1);
  }
  let payload = "";
  while (rank) {
    if (payload.length >= META_LIMITS.maxPayloadCharacters) throw tooLarge();
    rank--;
    payload = ASCII[Number(rank % RADIX)] + payload;
    rank /= RADIX;
  }
  return payload;
}
