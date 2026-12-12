import assert from "node:assert/strict";
import test from "node:test";
import { decodeStructuredQuery, encodeStructuredQuery } from "../src/query-url-codec.js";
import { createCompressionResult } from "../src/web/url-service.js";
import { resolvePayloadFragment } from "../src/web/redirect.js";

const base = "https://uf.do/#";

test("structured query links restore duplicate keys, case-sensitive escapes and the empty fragment", () => {
  const href = "https://www.gov.uk/guidance/find-a-job?x=%2f&x=%2F#";
  const result = createCompressionResult(href, base, "auto", { askBeforeOpening: true });
  const candidate = result.trace.candidates.structuredQuery.payload;
  assert.ok(result.payload.length <= candidate.length);
  assert.equal(candidate, "AA:eAX7qHS=NBZkx4Ef4.M:*;rzUMO=");
  assert.deepEqual(resolvePayloadFragment(new URL(result.shortUrl).hash), {
    ok: true, destination: href, destinationScheme: "https", askBeforeOpening: true
  });
  assert.throws(() => decodeStructuredQuery(candidate, candidate.length, href.length - 1), /limit/);
});

test("structured query preserves empty fields, flags, extra equals, and values repeated within the URL", () => {
  const href = "https://example.com/p?x=&flag&&x=%2f%2F&ref=alpha_=beta&next=alpha_=beta&empty=#";
  const payload = encodeStructuredQuery(new URL(href), 802);
  assert.ok(payload);
  assert.equal(decodeStructuredQuery(payload, 802, 512), href);
  assert.equal(encodeStructuredQuery(new URL(href), payload.length - 1), null);
  assert.equal(resolvePayloadFragment("#AAAABC=").ok, false);
  assert.equal(resolvePayloadFragment("#AAab:~:cd=").ok, false);
});
