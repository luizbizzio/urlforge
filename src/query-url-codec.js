import model from "./structured-query-model-v1.json" with { type: "json" };
import { createQueryCodec, isStructuredQueryPayload } from "./structured-query.js";

let queryCodec;
// The v1 vocabulary and option combination are required to read older links.
const codec = () => queryCodec ??= createQueryCodec({ model, transitions: true, conditionalFlag: true, hybridAlphabet: true });

export { isStructuredQueryPayload };

export function encodeStructuredQuery(url, limit) {
  return url.search ? codec().encode(url, limit) : null;
}

export function decodeStructuredQuery(payload, maxCharacters, maxBytes) {
  return codec().decode(payload, maxCharacters, maxBytes);
}
