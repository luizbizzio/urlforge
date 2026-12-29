export const CHROME_STORE_URL = "https://chromewebstore.google.com/detail/urlforge/ngjghcoldjcaakiiplbeihchaejcahhl";
export const FIREFOX_STORE_URL = "https://addons.mozilla.org/firefox/addon/urlforge/";

export function extensionStoreUrl(userAgent) {
  return /\bFirefox\//.test(userAgent) ? FIREFOX_STORE_URL : CHROME_STORE_URL;
}

// The markup links to the Chrome store, which also serves other Chromium browsers.
if (typeof document !== "undefined") {
  const link = document.getElementById("extension-link");
  if (link) link.href = extensionStoreUrl(navigator.userAgent);
}
