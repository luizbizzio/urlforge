import test from "node:test";
import assert from "node:assert/strict";
import { encodePackedHeader, unpackHeader } from "../src/compact-fragment.js";
import { SAFE_FRAGMENT_ALPHABET } from "../src/output-encoding.js";
import { compress } from "../vendor/ha.mr/docs/compress.js";
import { outputAlphabetASCII } from "../vendor/ha.mr/docs/alphabets.js";
import { resolvePayloadFragment } from "../src/web/redirect.js";
import { createCompressionResult } from "../src/web/url-service.js";

test("portless header preserves both schemes, TLD boundaries and paths", () => {
  const ends = new Set();
  for (let i = 0; i < 1200; i++) {
    const tld = ["com", "org", "it", "studio", "design", "example", "us"][i % 7];
    const x = (i % 2 ? "https://" : "http://") + (i % 3 ? "" : "www.") +
      "site" + i + "." + tld + (i % 4 ? "/" : "/docs/test");
    const body = compress(x, [...SAFE_FRAGMENT_ALPHABET]);
    const p = encodePackedHeader(body, 802);
    if (!p) continue;
    ends.add(p.at(-1));
    assert.equal(unpackHeader(p, 802), body);
    assert.equal(encodePackedHeader(body, p.length - 1), null);
    for (const prefix of ["#", "#:"]) {
      const result = resolvePayloadFragment(new URL("https://uf.do/" + prefix + p).hash);
      assert.equal(result.destination, x);
      assert.equal(result.askBeforeOpening, prefix === "#:");
    }
  }
  assert.equal(ends.size, 18);
  for (const x of ["https://example.com:8080/", "https://example.org/index.html", "http://example.net/index.php"]) {
    assert.equal(encodePackedHeader(compress(x, [...SAFE_FRAGMENT_ALPHABET]), 802), null);
  }
  for (const bad of ["^", "a%[", ":x]", "a".repeat(802) + "|"]) assert.throws(() => unpackHeader(bad, 802));
});

test("automatic selection recovers short host and path regressions", () => {
  for (const x of ["https://pastecn.com/", "https://neiro.it/", "https://github.com/aozgaa/jbofs",
    "http://www.ncihc.org/", "https://a.co/if9Kqw2"]) {
    const {payload} = createCompressionResult(x, "https://uf.do#");
    assert.ok(payload.length <= compress(x, outputAlphabetASCII).length);
    assert.equal(resolvePayloadFragment("#" + payload).destination, x);
  }
});
