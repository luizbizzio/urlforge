import { startBackground } from "./background.js";

startBackground(copyFromOffscreenDocument);

// The service worker cannot reach the clipboard. A temporary document loads
// the codec, copies the link, and releases the models when it closes.
async function copyFromOffscreenDocument(url, preferences) {
  await closeOffscreenDocument();
  await chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: ["CLIPBOARD"],
    justification: "Copy the compressed link requested from the context menu or keyboard shortcut."
  });
  try { return await chrome.runtime.sendMessage({ type: "copy-short-link", url, preferences }); }
  finally { await closeOffscreenDocument(); }
}

// A document can outlive a service worker that stopped halfway through a copy.
async function closeOffscreenDocument() {
  const open = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (open.length) await chrome.offscreen.closeDocument();
}
