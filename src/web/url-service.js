import { compressBestUrl } from "../url-codec.js";
import { prepareDenseStep } from "../dense-model.js";
import { integerUrlProfileModel } from "../integer-url-codec.js";
import { getContextModel } from "../compact-context-codec.js";
import { prepareSuffixModel } from "../suffix-codec.js";
import { INPUT_URL_MAX_BYTES } from "./config.js";
import { CONFIRMATION_MARKER } from "./link-fragment.js";

const encoder = new TextEncoder();

// These lazy tables are only needed by the full selector. Prepare at most
// one per step, without encoding or storing a user's input.
const additionalModels = [integerUrlProfileModel, getContextModel, prepareSuffixModel];
export function prepareCompressionStep(mode) {
  if (mode === "hamr") return true;
  if (!prepareDenseStep(mode)) return false;
  if (mode === "fast") return true;
  additionalModels.shift()?.();
  return additionalModels.length === 0;
}

export class UrlInputError extends Error {
  constructor(code) { super(code); this.name = "UrlInputError"; this.code = code; }
}

export function validateDestination(input, maxBytes = INPUT_URL_MAX_BYTES) {
  if (typeof input !== "string" || !input.trim()) throw new UrlInputError("INVALID_URL");
  const value = input.trim();
  const inputBytes = encoder.encode(value).length;
  if (inputBytes > maxBytes) throw new UrlInputError("INPUT_LIMIT");
  let parsed;
  try { parsed = new URL(value); } catch { throw new UrlInputError("INVALID_URL"); }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new UrlInputError("INVALID_SCHEME");
  if (parsed.username || parsed.password) throw new UrlInputError("CREDENTIALS");
  return { url: parsed, normalizedUrl: parsed.href, inputBytes, destinationScheme: parsed.protocol.slice(0, -1) };
}

function linkFields(payload, originalCharacters, shortUrlBase, askBeforeOpening) {
  const marker = askBeforeOpening ? CONFIRMATION_MARKER : "";
  const shortUrl = `${shortUrlBase}${marker}${payload}`;
  const savedCharacters = originalCharacters - shortUrl.length;
  return {
    shortUrl,
    finalShortUrlCharacters: shortUrl.length,
    savedCharacters,
    savingsPercent: originalCharacters ? savedCharacters / originalCharacters * 100 : 0
  };
}

export function withLinkConfirmation(result, shortUrlBase, askBeforeOpening) {
  return { ...result, ...linkFields(result.payload, result.originalCharacters, shortUrlBase, askBeforeOpening) };
}

export function createCompressionResult(input, shortUrlBase, mode = "auto", { askBeforeOpening = false, measureTime = false } = {}) {
  const validated = validateDestination(input);
  const start = measureTime ? performance.now() : 0;
  const encoded = compressBestUrl(validated.normalizedUrl, mode);
  const compressionMs = measureTime ? performance.now() - start : undefined;
  const originalCharacters = validated.normalizedUrl.length;
  const selected = encoded.trace.candidates[encoded.trace.selectedCandidate];
  return {
    ...validated,
    ...(measureTime && { compressionMs }),
    payload: encoded.payload,
    payloadCharacters: encoded.payload.length,
    originalCharacters,
    ...linkFields(encoded.payload, originalCharacters, shortUrlBase, askBeforeOpening),
    selectedFamily: encoded.trace.selectedFamily === "ha.mr" ? "hamr" : "forge",
    selectedRepresentation: selected?.representation || null,
    trace: encoded.trace
  };
}
