import { message as text } from "../src/web/messages.js";
import { readPreferences } from "./preferences.js";

const WEB_PAGES = ["http://*/*", "https://*/*"];
const DEFAULT_TITLE = chrome.runtime.getManifest().action.default_title;
let queue = Promise.resolve();
let badgeTimer;

// Each browser supplies its own way to compress an address and copy the link.
export function startBackground(copyShortLink) {
  const copy = async url => copyShortLink(url, await readPreferences());

  chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({ id: "copy-link", title: "Copy short link", contexts: ["link"], targetUrlPatterns: WEB_PAGES });
      chrome.contextMenus.create({ id: "copy-page", title: "Copy short link to this page", contexts: ["page"], documentUrlPatterns: WEB_PAGES });
    });
  });

  chrome.contextMenus.onClicked.addListener(({ menuItemId, linkUrl, pageUrl }) => {
    enqueue(() => copy(menuItemId === "copy-link" ? linkUrl : pageUrl));
  });

  chrome.commands.onCommand.addListener(command => {
    if (command === "copy-page") enqueue(() => copyCurrentPage(copy));
  });
}

// Copy one link at a time. Chrome allows a single offscreen document.
function enqueue(task) {
  queue = queue.then(task).then(showOutcome, () => showOutcome({ ok: false }));
}

async function copyCurrentPage(copy) {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!/^https?:/i.test(tab?.url ?? "")) return { ok: false, message: text("noPageAddress") };
  return copy(tab.url);
}

function showOutcome({ ok, message = "The short link could not be copied." }) {
  clearTimeout(badgeTimer);
  chrome.action.setBadgeBackgroundColor({ color: ok ? "#ff8850" : "#b3263a" });
  chrome.action.setBadgeTextColor({ color: ok ? "#21140e" : "#ffffff" });
  chrome.action.setBadgeText({ text: ok ? "✓" : "!" });
  chrome.action.setTitle({ title: ok ? "Short link copied" : message });
  badgeTimer = setTimeout(() => {
    chrome.action.setBadgeText({ text: "" });
    chrome.action.setTitle({ title: DEFAULT_TITLE });
  }, ok ? 2000 : 8000);
}
