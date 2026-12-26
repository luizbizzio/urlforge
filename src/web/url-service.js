import { compressBestUrl } from "../url-codec.js";
import { prepareDenseStep } from "../dense-model.js";
import { integerUrlProfileModel } from "../integer-url-codec.js";
import { getContextModel } from "../compact-context-codec.js";
import { prepareSuffixModel } from "../suffix-codec.js";
import { INPUT_URL_MAX_BYTES } from "./config.js";
import { CONFIRMATION_MARKER } from "./link-fragment.js";
import { encodeUnicodeFragment } from "./unicode-fragment.js";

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
  const finalShortUrlCharacters = Array.from(shortUrl).length;
  const savedCharacters = originalCharacters - finalShortUrlCharacters;
  return {
    shortUrl,
    finalShortUrlCharacters,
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
  const unicode = mode === "unicode";
  const encoded = compressBestUrl(validated.normalizedUrl, unicode ? "auto" : mode);
  const payload = unicode ? encodeUnicodeFragment(encoded.payload) : encoded.payload;
  const compressionMs = measureTime ? performance.now() - start : undefined;
  const originalCharacters = validated.normalizedUrl.length;
  const selected = encoded.trace.candidates[encoded.trace.selectedCandidate];
  return {
    ...validated,
    ...(measureTime && { compressionMs }),
    payload,
    payloadCharacters: Array.from(payload).length,
    originalCharacters,
    ...linkFields(payload, originalCharacters, shortUrlBase, askBeforeOpening),
    selectedFamily: encoded.trace.selectedFamily === "ha.mr" ? "hamr" : "forge",
    selectedRepresentation: selected?.representation || null,
    trace: encoded.trace
  };
}

// Compress the same URL in each mode and in ha.mr alone, and keep the run with
// the median time. Unicode is Standard plus one step, so both share a run and
// cache effects cannot make the longer path look faster. Long URLs run less.
export function compareModes(input, shortUrlBase) {
  const runs = { auto: [], unicode: [], hamr: [] };
  const stop = performance.now() + 100;
  do {
    const auto = createCompressionResult(input, shortUrlBase, "auto", { measureTime: true });
    const start = performance.now();
    const payload = encodeUnicodeFragment(auto.payload);
    const compressionMs = auto.compressionMs + performance.now() - start;
    runs.auto.push(auto);
    runs.unicode.push({ ...auto, payload, payloadCharacters: Array.from(payload).length, compressionMs, ...linkFields(payload, auto.originalCharacters, shortUrlBase, false) });
    try { runs.hamr?.push(createCompressionResult(input, shortUrlBase, "hamr", { measureTime: true })); }
    catch (error) {
      if (error?.code !== "HAMR_UNSUPPORTED") throw error;
      runs.hamr = null;
    }
  } while (runs.auto.length < 5 && performance.now() < stop);
  const median = results => results && results.sort((a, b) => a.compressionMs - b.compressionMs)[results.length >> 1];
  return { auto: median(runs.auto), unicode: median(runs.unicode), hamr: median(runs.hamr) };
}
