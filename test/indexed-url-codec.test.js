import assert from "node:assert/strict";
import test from "node:test";
import { decodeIndexedUrl, encodeIndexedRoute, encodeUrlDictionary } from "../src/indexed-url-codec.js";
import { resolvePayloadFragment } from "../src/web/redirect.js";
import { createCompressionResult } from "../src/web/url-service.js";

const base = "https://uf.do/#";
const fixtures = [
  ["https://people.com/food/", "indexedRoute", "AADQ/"],
  ["https://www.facebook.com/blackentrepreneursday", "urlDictionary", "AAWG/q=j6*wGp+"]
];

test("indexed formats keep stable wire fixtures and open in confirmation mode", () => {
  for (const [url, representation, payload] of fixtures) {
    const encode = representation === "indexedRoute" ? encodeIndexedRoute : encodeUrlDictionary;
    assert.equal(encode(new URL(url), 8192), payload);
    assert.equal(resolvePayloadFragment("#:" + payload).destination, url);
    const result = createCompressionResult(url, base, "auto", { askBeforeOpening: true });
    assert.ok(result.payload.length <= payload.length);
    assert.equal(result.shortUrl.replace(/[?!.,:*_~]+$/, ""), result.shortUrl);
    assert.deepEqual(resolvePayloadFragment(new URL(result.shortUrl).hash), {
      ok: true, destination: url, destinationScheme: "https", askBeforeOpening: true
    });
  }
});

test("indexed formats preserve escaped spelling and reject invalid frames and limits", () => {
  const [route, word] = fixtures.map(([url]) => url + "?a=%2f&a=1#");
  for (const [encode, url] of [[encodeIndexedRoute, route], [encodeUrlDictionary, word]]) {
    const payload = encode(new URL(url), 8192);
    assert.ok(payload);
    assert.equal(decodeIndexedUrl(payload, payload.length, url.length), url);
    assert.throws(() => decodeIndexedUrl(payload, payload.length - 1, url.length));
    assert.throws(() => decodeIndexedUrl(payload, payload.length, url.length - 1));
  }
  for (const fragment of ["#AAAA/", "#AAWA+", "#AAW%+", "#AAW0+", "#AAW+", "#AA/"]) {
    assert.equal(resolvePayloadFragment(fragment).ok, false);
  }
});
