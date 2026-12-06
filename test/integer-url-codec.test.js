import assert from "node:assert/strict";
import test from "node:test";
import { decodeIntegerUrl, encodeIntegerUrl, isIntegerUrlPayload } from "../src/integer-url-codec.js";
import { resolvePayloadFragment } from "../src/web/redirect.js";
import { createCompressionResult } from "../src/web/url-service.js";

const base = "https://uf.do/#";

test("the integer candidate has a frozen fixture and preserves escapes, repeated keys and an empty fragment", () => {
  const href = "https://www.gov.uk/guidance/find-a-job?x=%2f&x=%2F#";
  const expected = "AB~AtP*14$-gJk*E~aE4s9EU5.f.$rME=";
  assert.deepEqual(resolvePayloadFragment("#:" + expected), {
    ok: true, destination: href, destinationScheme: "https", askBeforeOpening: true
  });
  assert.throws(() => decodeIntegerUrl(expected, expected.length, href.length - 1), /decoded limit/);
});

test("an expanded digit identifies the shorter integer payload and preserves the exact URL", () => {
  const href = "https://www.gov.uk/guidance/find-a-job?x=%2f&x=%2F#";
  const expected = "A./uOHZZ49Wn+Fde1PvUww?S/c:GMy;=";
  assert.equal(encodeIntegerUrl(new URL(href), expected.length), expected);
  assert.equal(encodeIntegerUrl(new URL(href), expected.length - 1), null);
  assert.deepEqual(resolvePayloadFragment("#:" + expected), {
    ok: true, destination: href, destinationScheme: "https", askBeforeOpening: true
  });
  assert.equal(isIntegerUrlPayload("A1:~:2="), false);
  assert.equal(isIntegerUrlPayload("AB&x;C="), false);
  assert.equal(isIntegerUrlPayload("AA:eAX7qHS=NBZkx4Ef4.M:*;rzUMO="), false);
});

test("the new frame does not claim a valid legacy alternate stream", () => {
  const payload = "AC_ZEeEj29K7?BFfFvKR/L@=Bxk2Ye=";
  assert.equal(isIntegerUrlPayload(payload), false);
  assert.equal(resolvePayloadFragment("#" + payload).ok, true);
  assert.equal(resolvePayloadFragment("#AAA=").ok, false);
  assert.equal(resolvePayloadFragment("#A%=").ok, false);
  assert.equal(resolvePayloadFragment("#A" + "B".repeat(9000) + "=").ok, false);
});

test("integer links fall back when doubled punctuation would break autolinking", () => {
  for (const href of ["https://en.wikipedia.org/wiki/Liffey_Railway_Bridge", "https://medium.com/@mariaccreis?source=---------2-----------------------"]) {
    const candidate = encodeIntegerUrl(new URL(href), 100);
    if (candidate) assert.match(candidate, /[:&]/);
    const result = createCompressionResult(href, base);
    assert.equal(resolvePayloadFragment(new URL(result.shortUrl).hash).destination, href);
  }
});
