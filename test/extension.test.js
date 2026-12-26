import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { createShortLink } from "../extension/short-link.js";
import { resolvePayloadFragment } from "../src/web/redirect.js";

const manifest = JSON.parse(readFileSync(new URL("../extension/manifest.json", import.meta.url), "utf8"));
const flush = () => new Promise(resolve => setImmediate(resolve));

function event() {
  const listeners = [];
  return { addListener: listener => listeners.push(listener), emit: (...values) => listeners.forEach(listener => listener(...values)) };
}

function fakeChrome({ saved = {}, tabUrl, reply = { ok: true }, leftoverDocument = false, firefox = false } = {}) {
  const calls = { menus: [], messages: [], badges: [], titles: [], created: 0, closed: 0 };
  let open = leftoverDocument;
  const chrome = {
    runtime: {
      onInstalled: event(),
      getManifest: () => manifest,
      getContexts: async () => open ? [{}] : [],
      sendMessage: async request => {
        assert.ok(open);
        calls.messages.push(request);
        if (reply instanceof Error) throw reply;
        return reply;
      }
    },
    commands: { onCommand: event() },
    tabs: { query: async () => [{ url: tabUrl }] },
    contextMenus: { onClicked: event(), removeAll: done => done(), create: item => calls.menus.push(item) },
    storage: { local: { get: async defaults => ({ ...defaults, ...saved }) } },
    offscreen: {
      createDocument: async () => { assert.equal(open, false); open = true; calls.created++; },
      closeDocument: async () => { assert.equal(open, true); open = false; calls.closed++; }
    },
    action: {
      setBadgeBackgroundColor() {}, setBadgeTextColor() {},
      setBadgeText: ({ text }) => calls.badges.push(text),
      setTitle: ({ title }) => calls.titles.push(title)
    }
  };
  if (firefox) delete chrome.offscreen;
  return { chrome, calls };
}

let instance = 0;
async function startBackground(t, options) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { chrome, calls } = fakeChrome(options);
  globalThis.chrome = chrome;
  t.after(() => { delete globalThis.chrome; });
  await import(`../extension/background-${options?.firefox ? "firefox" : "chrome"}.js?instance=${instance++}`);
  return { chrome, calls };
}

test("the extension asks for no site access and its manifest files exist", () => {
  assert.deepEqual(manifest.permissions, ["activeTab", "clipboardWrite", "contextMenus", "offscreen", "storage"]);
  for (const key of ["host_permissions", "optional_host_permissions", "content_scripts"]) assert.equal(manifest[key], undefined, key);
  assert.equal(manifest.version, undefined, "the build adds the package version");
  for (const icon of Object.values(manifest.icons)) assert.ok(existsSync(new URL(`../extension/public/${icon}`, import.meta.url)), icon);
  for (const file of [manifest.action.default_popup, "background-chrome.js", "background-firefox.js"]) assert.ok(existsSync(new URL(`../extension/${file}`, import.meta.url)), file);
});

test("extension links use uf.do and restore the destination in every mode", () => {
  const url = "https://example.com/articles/550e8400-e29b-41d4-a716-446655440000?q=1&q=2#part";
  for (const mode of ["auto", "unicode"]) {
    for (const askBeforeOpening of [false, true]) {
      const { shortUrl } = createShortLink(url, { mode, askBeforeOpening });
      assert.ok(shortUrl.startsWith("https://uf.do#"), shortUrl);
      const opened = resolvePayloadFragment(shortUrl.slice(shortUrl.indexOf("#")));
      assert.equal(opened.destination, url);
      assert.equal(opened.askBeforeOpening, askBeforeOpening);
    }
  }
});

test("addresses without a protocol use HTTPS, and other input is not guessed", () => {
  const open = input => createShortLink(input, { mode: "auto", askBeforeOpening: false }).normalizedUrl;
  assert.equal(open(" example.com/page?q=1#part "), "https://example.com/page?q=1#part");
  assert.equal(open("example.com:8443/?next=http://other.com"), "https://example.com:8443/?next=http://other.com");
  assert.equal(open("http://example.com/"), "http://example.com/");
  for (const input of ["example", "ftp://example.com", "javascript:alert(1)", "mailto:a@example.com", "a@example.com"]) {
    assert.throws(() => open(input), { name: "UrlInputError" }, input);
  }
});

test("context menu copies the link or page with the saved preferences", async t => {
  const { chrome, calls } = await startBackground(t, { saved: { mode: "unicode", askBeforeOpening: true } });
  chrome.runtime.onInstalled.emit();
  assert.deepEqual(calls.menus.map(({ id, contexts }) => [id, contexts]), [["copy-link", ["link"]], ["copy-page", ["page"]]]);

  const pageUrl = "https://example.com/page", linkUrl = "https://example.com/link";
  // Both clicks arrive before the first copy finishes.
  chrome.contextMenus.onClicked.emit({ menuItemId: "copy-link", linkUrl, pageUrl });
  chrome.contextMenus.onClicked.emit({ menuItemId: "copy-page", pageUrl });
  await flush();

  const preferences = { mode: "unicode", askBeforeOpening: true, useCurrentPage: true };
  assert.deepEqual(calls.messages, [linkUrl, pageUrl].map(url => ({ type: "copy-short-link", url, preferences })));
  assert.deepEqual([calls.created, calls.closed], [2, 2]);
  assert.deepEqual(calls.badges, ["✓", "✓"]);
  t.mock.timers.tick(2000);
  assert.equal(calls.badges.at(-1), "");
  assert.equal(calls.titles.at(-1), manifest.action.default_title);
});

test("the keyboard shortcut copies the current page and reports pages without a web address", async t => {
  assert.equal(manifest.commands["copy-page"].suggested_key.default, "Alt+U");
  const page = await startBackground(t, { tabUrl: "https://example.com/page", saved: { useCurrentPage: false } });
  page.chrome.commands.onCommand.emit("copy-page");
  await flush();
  assert.deepEqual(page.calls.messages.map(({ url }) => url), ["https://example.com/page"]);
  assert.deepEqual(page.calls.badges, ["✓"]);

  t.mock.timers.reset();
  for (const tabUrl of ["chrome://version/", undefined]) {
    const { chrome, calls } = await startBackground(t, { tabUrl });
    chrome.commands.onCommand.emit("copy-page");
    await flush();
    assert.deepEqual([calls.badges, calls.created], [["!"], 0]);
    assert.equal(calls.titles.at(-1), "This page has no web address to share.");
    t.mock.timers.reset();
  }
});

test("Firefox copies from its background page and explains rejected addresses", async t => {
  const copied = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async value => { copied.push(value); } } });
  t.after(() => { delete navigator.clipboard; });
  const { chrome, calls } = await startBackground(t, { firefox: true, tabUrl: "https://example.com/page", saved: { askBeforeOpening: true } });
  const settled = async count => { while (calls.badges.length < count) await flush(); };
  chrome.commands.onCommand.emit("copy-page");
  await settled(1);
  assert.deepEqual([calls.badges, calls.created, calls.messages], [["✓"], 0, []]);
  assert.equal(resolvePayloadFragment(copied[0].slice(copied[0].indexOf("#"))).destination, "https://example.com/page");
  assert.ok(copied[0].startsWith("https://uf.do#:"));

  chrome.contextMenus.onClicked.emit({ menuItemId: "copy-link", linkUrl: "https://user:secret@example.com/" });
  await settled(2);
  assert.equal(calls.badges[1], "!");
  assert.match(calls.titles.at(-1), /username or password/);
  assert.equal(copied.length, 1);
});

test("a failed copy is reported, cleaned up, and does not block the next one", async t => {
  const { chrome, calls } = await startBackground(t, { reply: new Error("closed"), leftoverDocument: true });
  chrome.contextMenus.onClicked.emit({ menuItemId: "copy-page", pageUrl: "https://example.com/" });
  chrome.contextMenus.onClicked.emit({ menuItemId: "copy-page", pageUrl: "https://example.com/" });
  await flush();
  assert.deepEqual(calls.badges, ["!", "!"]);
  assert.deepEqual([calls.created, calls.closed], [2, 3]);
});
