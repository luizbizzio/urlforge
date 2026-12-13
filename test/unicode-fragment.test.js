import assert from "node:assert/strict";
import test from "node:test";

import { META_LIMITS } from "../src/meta-codec.js";
import { resolvePayloadFragment } from "../src/web/redirect.js";
import { decodeUnicodeFragment, encodeUnicodeFragment } from "../src/web/unicode-fragment.js";
import { createCompressionResult, withLinkConfirmation } from "../src/web/url-service.js";

const base = "https://uf.do#";

test("Unicode packs the default payload, counting supplementary digits once", () => {
  const url = "https://example.com/articles/550e8400-e29b-41d4-a716-446655440000";
  const ascii = createCompressionResult(url, base);
  const result = createCompressionResult(url, base, "unicode");
  assert.equal(result.shortUrl, "https://uf.do#騣岑嵡琉畇諥譟䅑坚輙𠱺走宗");
  assert.equal(decodeUnicodeFragment(result.payload), ascii.payload);
  assert.equal(result.payloadCharacters, 13);
  assert.equal(result.finalShortUrlCharacters, 27);
  assert.equal(result.savedCharacters, 38);
  assert.equal(result.savingsPercent.toFixed(1), "58.5");
  const confirmed = withLinkConfirmation(result, base, true);
  assert.equal(confirmed.finalShortUrlCharacters, 28);
  assert.equal(confirmed.savedCharacters, 37);
  assert.deepEqual(withLinkConfirmation(confirmed, base, false), result);
});

test("raw and browser-escaped Unicode links preserve the destination and confirmation", () => {
  const url = "https://example.com/東京?a=1&a=2#café";
  for (const askBeforeOpening of [false, true]) {
    const result = createCompressionResult(url, base, "unicode", { askBeforeOpening });
    const escaped = new URL(result.shortUrl).hash;
    assert.ok(escaped.includes("%"));
    for (const hash of [escaped, decodeURIComponent(escaped)]) {
      assert.deepEqual(resolvePayloadFragment(hash), {
        ok: true, destination: new URL(url).href, destinationScheme: "https", askBeforeOpening
      });
    }
  }
});

test("bijective conversion preserves the full alphabet, leading A's and range boundaries", () => {
  const all = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_~.!$*+,/;=?@&':()[]^{}|#";
  for (const payload of ["A", "AA", "AAA" + all, "#".repeat(META_LIMITS.maxPayloadCharacters)]) {
    assert.equal(decodeUnicodeFragment(encodeUnicodeFragment(payload)), payload);
  }
  for (const cp of [0x4e00, 0x9fff, 0x3400, 0x4dbf, 0x20000, 0x2143f]) {
    const digit = String.fromCodePoint(cp);
    assert.equal(encodeUnicodeFragment(decodeUnicodeFragment(digit)), digit);
  }
});

test("invalid or oversized Unicode fragments fail before redirecting", () => {
  for (const bad of ["%E4%BA", "%25E4%25B8%2580", "一A", "一%", "一:", "😀", "\ud800", "\u4dc0", "\u{21440}"]) {
    assert.deepEqual(resolvePayloadFragment("#:" + bad), { ok: false, errorCode: "INVALID_ALPHABET" });
  }
  for (const bad of ["一".repeat(4000), "%E4%B8%80".repeat(6000)]) {
    assert.deepEqual(resolvePayloadFragment("#" + bad), { ok: false, errorCode: "PAYLOAD_TOO_LARGE" });
  }
});
