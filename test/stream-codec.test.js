import assert from "node:assert/strict";
import test from "node:test";
import { decodeDenseStreamFragment, encodeDenseStreamFragment, isDenseStreamFragment } from "../src/compact-fragment.js";
import { decodeStream, encodePrefixedUrl, encodeStatisticalUrl, encodeStream } from "../src/stream-codec.js";
import { compressBestUrl, tryDecompress } from "../src/url-codec.js";
import { createCompressionResult } from "../src/web/url-service.js";
import { resolvePayloadFragment } from "../src/web/redirect.js";

const base = "https://bench.example/#";

test("first-round links for all three codecs still decode", () => {
  const url = new URL("https://example.com/articles/how-we-built-a-language-model");
  const fixtures = [
    [encodeStream(url), "AO!OUxMz5Qrgd;7=?p~-Na+"],
    [encodeStatisticalUrl(url, false), "AuhPlodFf*kMB@e!j1hP=jah6/"],
    [encodeStatisticalUrl(url, true), "AoAmjszYwZBW3m/XKEk8tx_1:+PH_$"]
  ];
  for (const [encoded, frozen] of fixtures) {
    assert.ok(encoded.length <= frozen.length);
    assert.equal(tryDecompress(frozen).value, url.href);
  }
});

test("the stream wins on overlapping text and respects the decoded limit", () => {
  const url = `https://overlap-0.example/${"abcde".repeat(800)}?q=${"xyz".repeat(700)}`;
  for (const askBeforeOpening of [true, false]) {
    const result = createCompressionResult(url, base, "auto", { askBeforeOpening });
    assert.equal(result.selectedRepresentation, "urlStream");
    assert.ok(result.payloadCharacters <= 45);
    assert.deepEqual(resolvePayloadFragment(new URL(result.shortUrl).hash), {
      ok: true, destination: url, destinationScheme: "https", askBeforeOpening
    });
    assert.throws(() => decodeStream(result.payload, 8192, 1024), /limit exceeded/);
  }
});

test("stream candidates preserve escapes, punctuation, ports, and packed runs", () => {
  const urls = [
    "http://[2001:db8::1]:8765/a%2f/ABC?x=%2B&x=&flag#",
    "https://例え.テスト/東京%2f🐙?a=%ff&b=%aF&b=%FF#",
    "https://example.com/?abc=Run9gc_w2KKSGTqdRW147&lower=ab01234567fedcba&upper=C0FFEE1234FF&number=0000092345672348",
    "https://example.com/a?#"
  ];
  for (const input of urls) {
    const url = new URL(input);
    for (const payload of [encodeStream(url), encodeStatisticalUrl(url, true), encodeStatisticalUrl(url, false)]) {
      const link = base + ":" + payload;
      assert.equal(new URL(link).href, link);
      assert.equal(resolvePayloadFragment(new URL(link).hash).destination, url.href);
    }
    const { payload, trace } = compressBestUrl(url.href);
    const sizes = Object.values(trace.candidates).map(candidate => candidate.payload.length);
    assert.equal(payload.length, Math.min(...sizes));
  }
});

test("legacy links using the alternate alphabet still decode", () => {
  const url = new URL("https://example.com/path/14/196?x=%2f&k=2744#");
  const payload = "AC_ZEeEj29K7?BFfFvKR/L@=Bxk2Ye=";
  assert.ok(encodeStream(url).length <= payload.length);
  assert.equal(tryDecompress(payload).value, url.href);
  for (const malformed of ["AAA+", "A~:+", "AB&amp;C+", "A%41+", "AB&=", "AB+", "AK9*=", `A${"B".repeat(8192)}+`]) {
    assert.equal(tryDecompress(malformed).ok, false, malformed.slice(0, 20));
  }
});

test("dense framing preserves all codec tags and keeps the trailing hyphen in an autolink", () => {
  const fixtures = [
    ["https://en.wikipedia.org/wiki/History_of_science", 0, "0~chb!qaSCBf&Z-"],
    ["https://en.wikipedia.org/wiki/History_of_science", 1, "ils!G~a!16Vb&fRUC9'U$$pBIR;-"],
    ["https://example.com/path/14/196?x=%2f&k=2744#", 2, "pAGfgz0jOBhsG=ANeP*q0pSOB9v?*qzYw-"]
  ];
  for (const [url, format, payload] of fixtures) {
    assert.ok(isDenseStreamFragment(payload));
    const packed = decodeDenseStreamFragment(payload, payload.length);
    assert.equal(packed.format, format);
    assert.equal(encodeDenseStreamFragment(packed.packed, format, payload.length), payload);
    assert.equal(encodeDenseStreamFragment(packed.packed, format, payload.length - 1), null);
    assert.equal(tryDecompress(payload).value, url);
  }

  const url = fixtures[0][0];
  for (const askBeforeOpening of [false, true]) {
    const result = createCompressionResult(url, base, "auto", { askBeforeOpening });
    assert.equal(result.trace.candidates.prefixedUrl.payload, "I?r!eRH6sT-");
    assert.ok(result.payload.length <= result.trace.candidates.prefixedUrl.payload.length);
    const autolink = result.shortUrl.replace(/[?!.,:*_~]+$/, "");
    assert.equal(autolink, result.shortUrl);
    assert.deepEqual(resolvePayloadFragment(new URL(autolink).hash), {
      ok: true, destination: url, destinationScheme: "https", askBeforeOpening
    });
  }
});

test("prefix templates preserve title separators, duplicate parameters and escapes", () => {
  const urls = [
    "https://en.wikipedia.org/wiki/History_of_the_transistor?name=two_parts&name=-x%2f#Section_one",
    "https://en.m.wikipedia.org/wiki/Finite-state_machine?x=%2f&x=#",
    "https://github.com/a"
  ];
  for (const input of urls) {
    const url = new URL(input);
    const payload = encodePrefixedUrl(url);
    assert.ok(isDenseStreamFragment(payload));
    assert.equal(encodePrefixedUrl(url, payload.length), payload);
    assert.equal(encodePrefixedUrl(url, payload.length - 1), null);
    assert.equal(decodeStream(payload, payload.length, url.href.length), url.href);
    assert.throws(() => decodeStream(payload, payload.length, url.href.length - 1), /limit exceeded/);
    if (url.hostname === "en.wikipedia.org") {
      const { packed } = decodeDenseStreamFragment(payload, payload.length);
      assert.equal(Number((packed >> 1n) % 32n), 30);
    }
  }
  // The swapped index must change at least one separator in the title.
  const plain = encodePrefixedUrl(new URL("https://en.wikipedia.org/wiki/A"));
  const { packed, format } = decodeDenseStreamFragment(plain, plain.length);
  const swapped = encodeDenseStreamFragment(packed + 60n, format, plain.length + 1);
  assert.ok(swapped);
  assert.equal(tryDecompress(swapped).ok, false);
});

test("both schemes respect the exact frame and decoded URL limits", () => {
  const encoders = [encodeStream, (url, limit) => encodeStatisticalUrl(url, false, limit),
    (url, limit) => encodeStatisticalUrl(url, true, limit)];
  for (const scheme of ["http", "https"]) {
    const url = new URL(`${scheme}://example.com/demo`);
    for (const encode of encoders) {
      const payload = encode(url);
      assert.equal(encode(url, payload.length), payload);
      assert.equal(encode(url, payload.length - 1), null);
      assert.equal(decodeStream(payload, payload.length, url.href.length), url.href);
      assert.throws(() => decodeStream(payload, payload.length, url.href.length - 1), /limit exceeded/);
    }
  }
});
