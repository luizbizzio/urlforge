import { errorMessageKey, message } from "../src/web/messages.js";
import { createShortLink } from "./short-link.js";

const field = document.getElementById("clipboard");

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request?.type !== "copy-short-link") return;
  try {
    field.value = createShortLink(request.url, request.preferences).shortUrl;
    field.select();
    // The async Clipboard API needs focus, which offscreen documents never have.
    const ok = document.execCommand("copy");
    sendResponse({ ok, ...(!ok && { message: message("copyFailure") }) });
  } catch (error) {
    sendResponse({ ok: false, message: message(errorMessageKey(error)) });
  }
});
