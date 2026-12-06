import { isShareableCompact } from "./compact-fragment.js";
import * as latent from "./adaptive-alphabet-codec.js";
import * as joint from "./joint-origin-codec.js";
import { decodeMarkedRadix } from "./marked-radix.js";

export function encodeMixture(url, limit, allowPair = false) {
  const first = latent.encodeMixture(url, limit, undefined, allowPair);
  const second = joint.encodeMixture(url, first ? first.length - 1 : limit, allowPair);
  return second ?? first;
}

export function decodeMixture(payload, maxCharacters, maxBytes) {
  if (payload.length > maxCharacters || !isCombinedPayload(payload)) throw new Error("Invalid combined frame");
  const rank = decodeMarkedRadix(payload.slice(1, -1));
  return decodeMixtureRank(rank, maxBytes);
}

export function decodeMixtureRank(rank, maxBytes) {
  const destination = (rank & 1n) === 0n ? latent.decodeRank(rank >> 1n) : joint.decodeRank(rank >> 1n);
  if (destination.length > maxBytes) throw new Error("Combined URL exceeds the decoded limit");
  return destination;
}

export function isCombinedPayload(payload) {
  return typeof payload === "string" && payload.length <= 802 && payload.endsWith("&")
    && /^A[A-Za-z0-9_~.!$*+,/;=?@&:-]+&$/.test(payload)
    && /[:&]/.test(payload.slice(1, -1)) && !/\.\.|\?\?/.test(payload) && isShareableCompact(payload);
}