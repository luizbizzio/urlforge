export const CHROME_STORE_URL = "https://chromewebstore.google.com/detail/urlforge/ngjghcoldjcaakiiplbeihchaejcahhl";
export const FIREFOX_STORE_URL = "https://addons.mozilla.org/firefox/addon/urlforge/";

export function extensionStore(userAgent) {
  if (/\bFirefox\//.test(userAgent)) return { url: FIREFOX_STORE_URL, label: "Add to Firefox" };
  // Edge and Opera also install from the Chrome store, but "Add to Chrome" would confuse their users.
  const isChrome = /\bChrome\//.test(userAgent) && !/\b(?:Edg|OPR)\//.test(userAgent);
  return { url: CHROME_STORE_URL, label: isChrome ? "Add to Chrome" : "Get the extension" };
}

if (typeof document !== "undefined") {
  const link = document.getElementById("extension-link");
  if (link) {
    const { url, label } = extensionStore(navigator.userAgent);
    link.href = url;
    link.querySelector("span").textContent = label;
  }
}
