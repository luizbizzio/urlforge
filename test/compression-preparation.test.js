import assert from "node:assert/strict";
import test from "node:test";
import { createCompressionResult, prepareCompressionStep } from "../src/web/url-service.js";
import { resolvePayloadFragment } from "../src/web/redirect.js";

test("idle preparation can be interrupted, resumed and upgraded from Fast", () => {
  const url = "https://example.com/articles/550e8400-e29b-41d4-a716-446655440000";
  const compress = mode => createCompressionResult(url, "https://uf.do#", mode);
  assert.equal(prepareCompressionStep("hamr"), true);
  assert.equal(prepareCompressionStep("fast"), false);
  assert.equal(prepareCompressionStep("fast"), false);
  const fast = compress("fast");
  assert.equal(resolvePayloadFragment("#" + fast.payload).destination, url);
  assert.equal(prepareCompressionStep("fast"), true);
  assert.equal(prepareCompressionStep("auto"), false);
  const auto = compress("auto");
  assert.equal(resolvePayloadFragment("#" + auto.payload).destination, url);
  for (let i = 0; !prepareCompressionStep("forge"); i++) assert.ok(i < 100);
  assert.equal(prepareCompressionStep("auto"), true);
  assert.equal(compress("fast").payload, fast.payload);
  assert.equal(compress("auto").payload, auto.payload);
});

test("idle steps alone can fully prepare both models", async () => {
  const cold = await import("../src/dense-model.js?cold");
  const warm = await import("../src/dense-model.js?warm");
  for (let i = 0; !warm.prepareDenseStep("auto"); i++) assert.ok(i < 200);
  for (const name of ["resolveDense", "resolveForward"]) {
    for (const history of [0, 12345, 98 ** 7]) {
      assert.deepEqual(warm[name](history), cold[name](history));
    }
  }
});
