import { resolvePublicConfig } from "../src/web/config.js";
import { createCompressionResult } from "../src/web/url-service.js";

// Extension pages have their own origin, so links use the public site
// unless PUBLIC_SHORT_URL_BASE was set for the build.
const { shortUrlBase } = resolvePublicConfig(import.meta.env, { origin: "https://uf.do" });

// People often paste an address without its protocol. The dot separates
// a host from a word that is still being typed.
function completeUrl(input) {
  const value = input.trim();
  const startsWithHost = /^[^\s/?#]+\.[^\s/?#]+(?:[:/?#]|$)/i.test(value);
  return startsWithHost && !/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? `https://${value}` : value;
}

export function createShortLink(url, { mode, askBeforeOpening }) {
  return createCompressionResult(completeUrl(url), shortUrlBase, mode, { askBeforeOpening });
}
