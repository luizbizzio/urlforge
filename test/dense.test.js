import { isCompactFragment } from "../src/output-encoding.js";
import assert from "node:assert/strict";
import test from "node:test";
import { encodeDoublePair, decodeDoublePair } from "../src/double-pair.js";
import { encodeDense, decodeDense, encodeDenseRank, decodeDenseRank } from "../src/dense-codec.js";
import { createCompressionResult } from "../src/web/url-service.js";
import { resolvePayloadFragment } from "../src/web/redirect.js";

test("double pairs have a unique rank, length bound and balanced layout", () => {
  assert.equal(encodeDoublePair(0n, 5), "()()A");
  assert.equal(encodeDoublePair(1n, 5), "(())A");
  assert.equal(encodeDoublePair(124n, 5), null);
  for (let rank = 0n; rank < 20000n; rank++) {
    const s = encodeDoublePair(rank, 9);
    if (!s) continue;
    assert.equal(decodeDoublePair(s), rank);
    assert.equal(encodeDoublePair(rank, s.length - 1), null);
  }
  for (const n of [10, 64, 256, 802]) {
    const s = "((" + "a".repeat(n - 5) + "))Z";
    assert.equal(encodeDoublePair(decodeDoublePair(s), n), s);
  }
  for (const bad of ["(ab)c", "()()!", ")(()Z", "((x)z", "()()x\n", "(:~:)()z",
    ":()()a", "(%)()b", "((()))b", "()()a..b", "a".repeat(798) + "()()z"]) {
    assert.throws(() => decodeDoublePair(bad));
  }
});

test("dense wire, confirmation, IPv4, leading zeros, overlaps and limits", () => {
  for (const [href, payload] of [
    ["https://www.facebook.com/blackentrepreneursday", ")aR{+a"],
    ["https://0.0.0.0/", "3{O"],
    ["https://github.com/", "[J"],
    ["http://192.168.10.1:8080/a?b=%2f&b=%2F#", "5ThP_r8Fu)xQnkW#NDf{NxWsy"],
    ["https://example.org/" + "a".repeat(1004), "ZU.e4f3}Y"]
  ]) {
    const url = new URL(href);
    assert.equal(encodeDense(url, 802), payload);
    assert.equal(encodeDense(url, payload.length - 1), null);
    assert.equal(decodeDense(payload, payload.length, href.length), href);
    assert.throws(() => decodeDense(payload, payload.length, href.length - 1));
    assert.throws(() => decodeDense(payload, payload.length - 1, href.length));
    const hash = new URL("https://uf.do#:" + payload).hash;
    const result = resolvePayloadFragment(hash);
    assert.equal(result.destination, href);
    assert.equal(result.askBeforeOpening, true);
  }
  for (const href of ["https://example.org/" + "a".repeat(1005), "https://a:b@host/", "ftp://host/"]) {
    assert.equal(encodeDense(new URL(href), 802), null);
  }
  for (const bad of ["()()A", "(())A", "(((x)))a", "():~:()z"]) {
    assert.equal(resolvePayloadFragment("#" + bad).ok, false);
  }
});

test("deterministic mixed URLs preserve serialized spelling", () => {
  let seed = 798137;
  const rand = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n);
  const alphabet = "abcdefXYZ01278-_+~%=;:/?&!.#()[]";
  let checked = 0;
  for (let i = 0; i < 1000; i++) {
    const host = ["127.0.0.1:8123", "[::1]", "münchen.de", "example.com"][i % 4];
    const part = Array.from({ length: 1 + rand(90) }, () => alphabet[rand(alphabet.length)]).join("");
    const url = new URL((i % 3 ? "https://" : "http://") + host + "/" + part.repeat(1 + rand(4)) + "?t=%2f&x=&x#");
    for (const trained of [true,false]) {
      const rank = encodeDenseRank(url, trained);
      assert.equal(decodeDenseRank(rank, 1024, trained), url.href);
    }
    const payload = encodeDense(url, 802);
    if (!payload) continue;
    checked++;
    assert.equal(resolvePayloadFragment(new URL("https://uf.do#" + payload).hash).destination, url.href);
  }
  assert.ok(checked > 800);
});

test("Auto and Forge can win, manual ha.mr remains separate", () => {
  const url = "https://www.facebook.com/blackentrepreneursday";
  for (const mode of ["auto", "forge"]) {
    const result = createCompressionResult(url, "https://uf.do#", mode);
    assert.equal(result.selectedRepresentation, "dense");
    assert.ok(Object.values(result.trace.candidates).every(c => c.name === "dense" || c.payload.length > result.payload.length));
  }
  const manual = createCompressionResult("https://example.com/", "https://uf.do#", "hamr");
  assert.equal(manual.trace.candidates.dense, undefined);
});

test("base 87 uses a disjoint alphabet and survives fragment serialization", async () => {
  const { encodeWideBody, decodeWideBody } = await import("../src/compact-fragment.js");
  for (let rank = 1n; rank < 20000n; rank++) {
    const body = encodeWideBody(rank, 802);
    if (!body) continue;
    assert.ok(isCompactFragment(body)); // Web app must load the full decoder.
    assert.equal(decodeWideBody(body), rank);
    assert.equal(new URL("https://uf.do#" + body).hash, "#" + body);
    assert.equal(encodeWideBody(rank, body.length - 1), null);
  }
  for (const n of [10, 128, 512, 802]) {
    const s = "A".repeat(n - 3) + "]|c";
    assert.equal(encodeWideBody(decodeWideBody(s), n), s);
  }
  for (const bad of ["a", "#^Z", "^a~", "&amp;^A", "A:~:|A", "%[a", ":}a", "^" + "A".repeat(802)]) {
    assert.throws(() => decodeWideBody(bad));
  }
});

test("fast and automatic preserve the same destination; automatic also checks alternatives", () => {
  for (const href of [
    "https://github.com/", "https://www.google.com/search?q=%2f&x=%2F&x=3#",
    "https://www.instagram.com/p/abc/123?id=10#f", "https://example.com/" + "a".repeat(1040),
    "http://127.0.0.1:8080/a?empty=&q=%E6%9D%B1%E4%BA%AC", "https://apps.apple.com/us/app/sample/id124"
  ]) {
    const fast = createCompressionResult(href, "https://uf.do#", "fast", {askBeforeOpening:true});
    const best = createCompressionResult(href, "https://uf.do#");
    const result = resolvePayloadFragment(new URL(fast.shortUrl).hash);
    assert.equal(result.destination,href);
    assert.equal(result.askBeforeOpening,true);
    assert.ok(best.payload.length <= fast.payload.length);
  }
  assert.throws(() => createCompressionResult("https://a:b@host/", "https://uf.do#", "fast"));
});

test("older IPv4 link and new internal marker both restore the exact address", () => {
  const x = "http://192.168.10.1:8080/a?b=%2f&b=%2F#";
  for (const p of ["A+XR1^LvE/Ni[u&diQT&'0.hkfxL", "5ThP_r8Fu)xQnkW#NDf{NxWsy"]) {
    for (const prefix of ["#", "#:"]) {
      const result = resolvePayloadFragment(new URL("https://uf.do" + prefix + p).hash);
      assert.equal(result.destination, x);
      assert.equal(result.askBeforeOpening, prefix === "#:");
    }
  }
  for (const p of ["#xY", "x##Y", "x#", "a#%b", "a#b".repeat(268)]) {
    assert.equal(resolvePayloadFragment("#" + p).ok, false);
  }
});

test("keep the original plan when a smaller rank fails the sharing filter", () => {
  const url = new URL("https://codeberg.org/jSt5VXPxEv/n8hW13oEnjnF/pipelines/LRQ9GaJul3UamLPj?ref=psFIKFTpaE_U");
  const payload = encodeDense(url, 64);
  assert.ok(payload && payload.length <= 64);
  assert.equal(resolvePayloadFragment("#" + payload).destination, url.href);
  assert.equal(encodeDense(url, payload.length - 1), null);
});
