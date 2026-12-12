import assert from "node:assert/strict";
import test from "node:test";
import { encodeDenseRank, decodeDenseRank } from "../src/dense-codec.js";
import { encodeForward, decodeForward, isForward } from "../src/compact-fragment.js";
import { resolvePayloadFragment } from "../src/web/redirect.js";

test("forward model preserves normalized addresses and respects limits", () => {
  for (const x of ["https://example.com/", "http://127.0.0.1:8080/a?a=1&a=2#ok",
    "https://münchen.de/á?q=日本語", "https://example.org/a%2Fb?x=+&y=#"]) {
    const url = new URL(x);
    const rank = encodeDenseRank(url, true, true);
    assert.equal(decodeDenseRank(rank, 4096, true, true), url.href);
    assert.throws(() => decodeDenseRank(rank, 1, true, true));
    const text = encodeForward(rank, 802);
    assert.ok(isForward(text));
    assert.equal(decodeForward(text), rank);
    assert.equal(encodeForward(rank, text.length - 1), null);
    for (const prefix of ["#", "#:"]) {
      assert.equal(resolvePayloadFragment(new URL("https://uf.do/" + prefix + text).hash).destination, url.href);
    }
  }
  for (const bad of ["abc-", "[a!", "[%+", "[".repeat(802) + "-"]) {
    assert.throws(() => decodeForward(bad));
  }
});
