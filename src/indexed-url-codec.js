import model from "./url-dictionary-v1.json" with { type: "json" };
import { createRouteCodec, isRoutePayload } from "./url-route-codec.js";
import { createWordCodec, isWordPayload } from "./url-word-codec.js";

// These tables and their order are part of the wire format. Train a new table
// under a new tag and keep the v1 decoder for existing links.
let routeCodec, wordCodec;
const route = () => routeCodec ??= createRouteCodec(model.routes);
const word = () => wordCodec ??= createWordCodec(["https://en.wikipedia.org/wiki/", ...model.routes], model.words);

export const encodeIndexedRoute = (url, limit) => route().encode(url, limit);
export const encodeUrlDictionary = (url, limit) => word().encode(url, limit);

export const isIndexedUrlPayload = payload => isRoutePayload(payload) || isWordPayload(payload);

export function decodeIndexedUrl(payload, maxCharacters, maxBytes) {
  return (isRoutePayload(payload) ? route() : word()).decode(payload, maxCharacters, maxBytes);
}
