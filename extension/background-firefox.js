import { errorMessageKey, message } from "../src/web/messages.js";
import { startBackground } from "./background.js";

startBackground(copyFromBackgroundPage);

// Firefox runs background scripts in a page that can write to the clipboard itself.
async function copyFromBackgroundPage(url, preferences) {
  try {
    const { createShortLink } = await import("./short-link.js");
    await navigator.clipboard.writeText(createShortLink(url, preferences).shortUrl);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: message(error?.code ? errorMessageKey(error) : "copyFailure") };
  }
}
