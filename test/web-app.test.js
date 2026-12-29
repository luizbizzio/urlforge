import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

import { INPUT_URL_MAX_BYTES, QR_MAX_LINK_CHARACTERS, resolvePublicConfig } from "../src/web/config.js";
import { CHROME_STORE_URL, extensionStore, FIREFOX_STORE_URL } from "../src/web/extension-link.js";
import { createQrArtifacts, createQrModel, QrCodeError, renderQrPngBlob } from "../src/web/qr.js";
import { resolvePayloadFragment } from "../src/web/redirect.js";
import { readShortcutDestination } from "../src/web/shortcut.js";
import { compareModes, createCompressionResult, UrlInputError, validateDestination, withLinkConfirmation } from "../src/web/url-service.js";

const localLocation = { origin: "http://localhost:5173", href: "http://localhost:5173/" };

test("the first-paint routing script is allowed by CSP and recognizes link and shortcut entries", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const script = html.match(/<script data-base="%BASE_URL%">([\s\S]*?)<\/script>/)[1];
  const hash = createHash("sha256").update(script).digest("base64");
  assert.ok(html.includes(`script-src 'self' 'sha256-${hash}'`));
  for (const [path, entry] of [
    ["/app/", undefined],
    ["/app/#:payload", "redirect"],
    ["/app/https://example.com/#target", "shortcut"],
    ["/app/compress", "shortcut"]
  ]) {
    const dataset = {};
    const document = { currentScript: { dataset: { base: "/app/" } }, documentElement: { dataset } };
    runInNewContext(script, { document, location: new URL(`https://example.net${path}`) });
    assert.equal(dataset.entry, entry, path);
  }
});

test("address bar shortcut preserves the serialized destination and its delimiters", () => {
  for (const destination of [
    "https://youtube.com/afnsodignsdo",
    "http://example.com:8080/a//b/%2f?q=1+2&q=%26#original%20fragment",
    "https://example.com/?#"
  ]) {
    for (const basePath of ["/", "/urlforge/"]) {
      const location = new URL(`https://uf.do${basePath}${destination}`);
      const input = readShortcutDestination(location, basePath);
      assert.equal(input, destination);
      const { shortUrl } = createCompressionResult(input, "https://uf.do/#");
      assert.equal(resolvePayloadFragment(new URL(shortUrl).hash).destination, destination);
    }
  }
});

test("address bar shortcut leaves normal and redirect links to their original handlers", () => {
  for (const path of ["/", "/#payload", "/#:payload", "/?url=https://example.com", "/privacy", "/ftp://example.com", "/https-example.com"]) {
    assert.equal(readShortcutDestination(new URL(`https://uf.do${path}`)), null, path);
  }
  assert.equal(readShortcutDestination(new URL("https://uf.do/other/https://example.com"), "/urlforge/"), null);
});

test("web compression preserves HTTP, HTTPS, Unicode, duplicate query values, and fragments", () => {
  const config = resolvePublicConfig({}, localLocation);
  const inputs = [
    "http://example.com/path",
    "https://example.com/path",
    "https://例え.テスト/東京/🚀?q=ação",
    "https://example.com/path?dup=&dup=one&dup=two",
    "https://example.com/path?x=1#original%20fragment"
  ];
  for (const input of inputs) {
    const result = createCompressionResult(input, config.shortUrlBase);
    const resolved = resolvePayloadFragment(new URL(result.shortUrl).hash);
    assert.equal(resolved.ok, true, input);
    assert.equal(resolved.destination, new URL(input).href, input);
    assert.equal(result.shortUrl, `${config.shortUrlBase}${result.payload}`);
  }
});

test("codec modes preserve the complete URL and Automatic picks the smallest result", () => {
  const base = "https://uf.do/#";
  for (const destination of [
    "https://example.com/articles/how-we-built-a-language-model",
    "https://github.com/mikuta0407/win4wine"
  ]) {
    const forge = createCompressionResult(destination, base, "forge");
    const hamr = createCompressionResult(destination, base, "hamr");
    const auto = createCompressionResult(destination, base, "auto");
    assert.equal(forge.selectedFamily, "forge");
    assert.equal(hamr.selectedFamily, "hamr");
    assert.equal(auto.payloadCharacters, Math.min(forge.payloadCharacters, hamr.payloadCharacters));
    for (const result of [forge, hamr, auto]) {
      assert.equal(resolvePayloadFragment(new URL(result.shortUrl).hash).destination, destination);
    }
  }
  const signed = "https://example.com/a?x=%2f&x=&flag#";
  assert.throws(() => createCompressionResult(signed, base, "hamr"), { code: "HAMR_UNSUPPORTED" });
  for (const mode of ["forge", "auto"]) {
    const result = createCompressionResult(signed, base, mode);
    assert.equal(resolvePayloadFragment(new URL(result.shortUrl).hash).destination, signed);
  }
});

test("comparison matches each mode compressed on its own and reports URLs ha.mr cannot keep", () => {
  const base = "https://uf.do#";
  const url = "https://en.wikipedia.org/wiki/List_of_Internet_top-level_domains";
  const links = compareModes(url, base);
  assert.deepEqual(Object.keys(links), ["auto", "unicode", "hamr"]);
  for (const [mode, link] of Object.entries(links)) {
    const { trace, compressionMs, ...fields } = link;
    const { trace: _, ...expected } = createCompressionResult(url, base, mode);
    assert.deepEqual(fields, expected, mode);
    assert.ok(Number.isFinite(compressionMs) && compressionMs >= 0, mode);
  }
  assert.ok(links.unicode.compressionMs >= links.auto.compressionMs);
  const unsupported = compareModes("https://example.com/a?x=%2f&x=&flag#", base);
  assert.equal(unsupported.hamr, null);
  assert.ok(unsupported.auto.shortUrl);
});

test("URL validation rejects invalid and non-HTTP(S) destinations", () => {
  assert.throws(() => validateDestination("not a URL"), error => error instanceof UrlInputError && error.code === "INVALID_URL");
  assert.throws(() => validateDestination("javascript:alert(1)"), error => error instanceof UrlInputError && error.code === "INVALID_SCHEME");
  assert.throws(() => validateDestination("https://user:secret@example.com/"), error => error instanceof UrlInputError && error.code === "CREDENTIALS");
  assert.equal(resolvePayloadFragment("#.").ok, false);
});

test("input validation accepts exactly 8192 UTF-8 bytes and rejects the next byte", () => {
  const prefix = "https://example.com/";
  const exact = `${prefix}${"a".repeat(INPUT_URL_MAX_BYTES - new TextEncoder().encode(prefix).length)}`;
  assert.equal(new TextEncoder().encode(exact).length, INPUT_URL_MAX_BYTES);
  assert.equal(validateDestination(exact).inputBytes, INPUT_URL_MAX_BYTES);
  assert.throws(() => validateDestination(`${exact}a`), error => error instanceof UrlInputError && error.code === "INPUT_LIMIT");
});

test("short-link base falls back locally and accepts an official configured HTTPS base", () => {
  assert.deepEqual(resolvePublicConfig({}, localLocation), { shortUrlBase: "http://localhost:5173/#", shortUrlBaseSource: "local" });
  assert.equal(resolvePublicConfig({ PUBLIC_SHORT_URL_BASE: "https://urlforge.pages.dev/#" }, localLocation).shortUrlBase, "https://urlforge.pages.dev/#");
  assert.throws(() => resolvePublicConfig({ PUBLIC_SHORT_URL_BASE: "http://public.example/#" }, localLocation), /SHORT_URL_BASE_REQUIRES_HTTPS/);
});

test("the four official hosts generate uf.do links and self-hosted instances keep their own host", () => {
  for (const host of ["uf.do", "www.uf.do", "urlforge.luizbizzio.com", "urlforge.pages.dev"]) {
    const location = new URL(`https://${host}/`);
    const { shortUrlBase } = resolvePublicConfig({}, location);
    const original = "https://example.com/articles/how-we-built-a-language-model";
    const { shortUrl } = createCompressionResult(original, shortUrlBase);
    assert.equal(shortUrlBase, "https://uf.do#");
    assert.equal(new URL(shortUrl).href, shortUrl.replace("uf.do#", "uf.do/#"));
    assert.equal(new URL(shortUrl).origin, "https://uf.do");
    assert.equal(resolvePayloadFragment(new URL(shortUrl).hash).destination, original);
  }
  const location = new URL("https://urlforge.luizbizzio.com/");
  assert.equal(resolvePublicConfig({ PUBLIC_SHORT_URL_BASE: "https://custom.example/#" }, location).shortUrlBase, "https://custom.example/#");
  assert.equal(resolvePublicConfig({}, new URL("https://selfhost.example/")).shortUrlBase, "https://selfhost.example/#");
});

test("planned streams use the existing decoder and count the copied confirmation link", () => {
  const input = "https://developer.mozilla.org/en-US/docs/Web/API/HTMLTableCellElement/scope";
  const config = resolvePublicConfig({ PUBLIC_SHORT_URL_BASE: "https://uf.do/#" }, localLocation);
  const result = createCompressionResult(input, config.shortUrlBase, "auto", { askBeforeOpening: true });
  const planned = result.trace.candidates.plannedStream.payload;
  assert.equal(resolvePayloadFragment("#:" + planned).destination, input);
  assert.ok(result.payload.length <= planned.length);
  assert.ok(result.shortUrl.startsWith("https://uf.do#:"));
  assert.equal(result.finalShortUrlCharacters, result.shortUrl.length);
  const parsed = new URL(result.shortUrl);
  assert.equal(parsed.href.length, result.shortUrl.length + 1);
  const restored = resolvePayloadFragment(parsed.hash);
  assert.equal(restored.destination, input);
  assert.equal(restored.askBeforeOpening, true);
});

test("compression timing is optional, local to the result and preserved on confirmation", () => {
  const url = "https://example.com/articles/test";
  const base = "https://uf.do#";
  for (const mode of ["auto", "unicode", "fast", "forge", "hamr"]) {
    const plain = createCompressionResult(url, base, mode);
    const timed = createCompressionResult(url, base, mode, { measureTime: true });
    assert.ok(Number.isFinite(timed.compressionMs) && timed.compressionMs >= 0);
    assert.equal(plain.compressionMs, undefined);
    assert.equal(timed.shortUrl, plain.shortUrl);
    assert.equal(withLinkConfirmation(timed, base, true).compressionMs, timed.compressionMs);
  }
});

test("confirmation can reuse a compressed payload and update every length field", () => {
  const input = "https://developer.mozilla.org/ja/docs/Glossary/IPv6";
  const base = "https://uf.do#";
  const direct = createCompressionResult(input, base);
  const confirmed = createCompressionResult(input, base, "auto", { askBeforeOpening: true });
  assert.deepEqual(withLinkConfirmation(direct, base, true), confirmed);
  assert.deepEqual(withLinkConfirmation(confirmed, base, false), direct);
  assert.strictEqual(withLinkConfirmation(direct, base, true).trace, direct.trace);
});

test("optional confirmation wraps each codec payload without changing the destination", () => {
  const base = "https://uf.do/#";
  const destination = "https://example.com/articles/how-we-built-a-language-model?x=1#original%20fragment";
  for (const mode of ["forge", "hamr", "auto", "unicode"]) {
    const direct = createCompressionResult(destination, base, mode);
    const confirmed = createCompressionResult(destination, base, mode, { askBeforeOpening: true });
    assert.equal(direct.shortUrl, `${base}${direct.payload}`, mode);
    assert.equal(confirmed.shortUrl, `${base}:${direct.payload}`, mode);
    assert.equal(confirmed.payloadCharacters, direct.payloadCharacters);
    assert.equal(confirmed.finalShortUrlCharacters, direct.finalShortUrlCharacters + 1);
    for (const [result, askBeforeOpening] of [[direct, false], [confirmed, true]]) {
      const fragment = new URL(result.shortUrl).hash;
      assert.deepEqual(resolvePayloadFragment(fragment), { ok: true, destination, destinationScheme: "https", askBeforeOpening });
    }
  }
  assert.equal(resolvePayloadFragment("#:").ok, false);
  assert.equal(resolvePayloadFragment("#::").ok, false);
});

test("QR SVG and PNG are generated locally from the exact short URL", async () => {
  const shortUrl = "https://uf.example/#:.AbCd0123_-~";
  const artifacts = createQrArtifacts(shortUrl);
  assert.equal(artifacts.content, shortUrl);
  assert.equal(artifacts.model.content, shortUrl);
  assert.match(artifacts.svg, /^<svg/);
  assert.ok(artifacts.svg.includes(`data-url="${shortUrl}"`));
  assert.ok(artifacts.model.data.some(row => row.some(Boolean)));

  let canvas;
  const fakeDocument = { createElement(name) {
    assert.equal(name, "canvas");
    canvas = {
      width: 0, height: 0,
      getContext: () => ({ fillStyle: "", imageSmoothingEnabled: true, fillRect() {} }),
      toBlob: callback => callback(new Blob([shortUrl], { type: "image/png" }))
    };
    return canvas;
  } };
  const png = await renderQrPngBlob(artifacts.model, 512, fakeDocument);
  assert.equal(canvas.width, 512);
  assert.equal(canvas.height, 512);
  assert.equal(png.type, "image/png");
  assert.equal(await png.text(), shortUrl);
});

test("QR is blocked above the 2000-character product limit", () => {
  assert.equal(QR_MAX_LINK_CHARACTERS, 2000);
  assert.throws(() => createQrModel("x".repeat(QR_MAX_LINK_CHARACTERS + 1)), error => error instanceof QrCodeError && error.code === "QR_TOO_LONG");
});

test("the extension link opens the store for the visitor's browser and works without JavaScript", () => {
  assert.deepEqual(extensionStore("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0"), { url: FIREFOX_STORE_URL, label: "Add to Firefox" });
  const chrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
  assert.deepEqual(extensionStore(chrome), { url: CHROME_STORE_URL, label: "Add to Chrome" });
  assert.deepEqual(extensionStore(`${chrome} Edg/140.0.0.0`), { url: CHROME_STORE_URL, label: "Get the extension" });
  for (const page of ["index.html", "privacy.html"]) {
    const html = readFileSync(new URL(`../${page}`, import.meta.url), "utf8");
    assert.ok(html.includes(`id="extension-link" href="${CHROME_STORE_URL}"`), page);
    assert.ok(html.includes("/src/web/extension-link.js"), page);
  }
});
