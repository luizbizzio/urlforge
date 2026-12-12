import { decodePair, encodePair } from "../src/paired-frame.js";
import assert from "node:assert/strict";
import test from "node:test";
import { decodeMarkedRadix, encodeMarkedRadix, markedRadixCapacity } from "../src/marked-radix.js";
import { decodeCompactContext, encodeCompactContext, isCompactContextPayload } from "../src/compact-context-codec.js";
import { decodeStream } from "../src/stream-codec.js";
import { createCompressionResult } from "../src/web/url-service.js";
import { resolvePayloadFragment } from "../src/web/redirect.js";

test("marked radix enumerates each short body and round trips length boundaries", () => {
  const capacity = markedRadixCapacity(2);
  assert.equal(capacity, 310n);
  const bodies = new Set();
  for (let rank = 0n; rank < capacity; rank++) {
    const body = encodeMarkedRadix(rank, 2);
    assert.match(body, /[:&]/);
    assert.equal(decodeMarkedRadix(body), rank);
    bodies.add(body);
  }
  assert.equal(bodies.size, Number(capacity));
  assert.equal(encodeMarkedRadix(capacity, 2), null);
  for (const length of [3, 10, 63, 512]) {
    const rank = markedRadixCapacity(length) - 1n;
    const body = encodeMarkedRadix(rank, length);
    assert.equal(body.length, length);
    assert.equal(decodeMarkedRadix(body), rank);
  }
  assert.throws(() => decodeMarkedRadix("Ab"));
  assert.throws(() => decodeMarkedRadix(":%"));
});

test("compact context marks a separate frame and preserves URL spelling", () => {
  const href = "https://en.wikipedia.org/wiki/Calicivirus_endopeptidase?x=%2f&x=%2F&x=%E7%8C%AB&blank=&key#";
  const payload = encodeCompactContext(new URL(href), 128);
  assert.ok(isCompactContextPayload(payload));
  assert.throws(() => decodeStream(payload, 802, 8192));
  assert.equal(decodeCompactContext(payload, 802, 8192), href);
  assert.deepEqual(resolvePayloadFragment("#:" + payload), {
    ok: true, destination: href, destinationScheme: "https", askBeforeOpening: true
  });
  assert.throws(() => decodeCompactContext(payload, payload.length - 1, 8192));
  assert.throws(() => decodeCompactContext(payload, 802, href.length - 1));
  assert.equal(encodeCompactContext(new URL(href), payload.length - 1), null);
  for (const invalid of ["Aab@", "A:~:b@", "A&copy;@", "A:??@", "A:..@", "A:%@", "A::@\n"]) {
    assert.equal(isCompactContextPayload(invalid), false);
  }
});

test("Auto compares the compact model and reserve the confirmation marker", () => {
  const href = "https://developer.mozilla.org/ja/docs/Games/Techniques";
  const result = createCompressionResult(href, "https://uf.do/#", "auto", { askBeforeOpening: true });
  assert.ok(result.payload.length <= result.trace.candidates.compactContext.payload.length);
  assert.equal(resolvePayloadFragment(new URL(result.shortUrl).hash).destination, href);
});

test("both combined representations survive the public API and confirmation marker", () => {
  const cases = [
    ["https://developer.mozilla.org/ja/docs/Glossary/IPv6", 0n],
    ["https://www.example.net/hello/world", 1n]
  ];
  for (const [href, tag] of cases) {
    const result = createCompressionResult(href, "https://uf.do#", "auto", { askBeforeOpening: true });
    const combined = result.trace.candidates.combined.payload;
    assert.ok(result.payload.length <= combined.length);
    assert.equal(resolvePayloadFragment("#:" + combined).destination, href);
    assert.equal(decodePair(combined) & 3n, 2n * tag + 1n);
    const decoded = resolvePayloadFragment(new URL(result.shortUrl).hash);
    assert.equal(decoded.destination, href);
    assert.equal(decoded.askBeforeOpening, true);
  }
});

test("paired ranks preserve gap positions, leading zeros and length limits", () => {
  for (let rank = 0n; rank < 15000n; rank++) {
    const payload = encodePair(rank, 5);
    if (!payload) continue; // Unshareable syntax uses the existing fallback.
    assert.equal(decodePair(payload), rank);
    assert.equal(encodePair(rank, payload.length - 1), null);
  }
  assert.equal(encodePair(0n, 3), "()A");
  for (const bad of ["(a", "a)b", "((a))b", "a()()b", ":()a", "(%)b", "()a!", "()a\n", "A".repeat(800) + "()a"]) {
    assert.throws(() => decodePair(bad));
  }
});

test("pre-pair links retain their original destinations", () => {
  for (const [payload, href] of [
    ["AW-&Q88Y5.R5ZVPQK;uve&", "https://developer.mozilla.org/ja/docs/Glossary/IPv6"],
    ["Am8s/8mlKh!McJh1@&@", "https://developer.mozilla.org/ja/docs/Games/Techniques"],
    ["AB&qp7Fpz84H7+HnvEr$f9ahvs$X.S2:-rRduc,v8?kI/C+:0tDCk~YyCO1Z3B&",
      "https://www.gov.uk/employment-tribunal-decisions/mr-u-kienecker-v-headquarters-hair-transplants-6014437-slash-2025"]
  ]) assert.equal(resolvePayloadFragment("#" + payload).destination, href);
});
