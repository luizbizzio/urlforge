import { decodeOutput } from "./output-encoding.js";
import { SUFFIX_END, suffixSymbolAt } from "./suffix-context.js";
import { resolveIntegerUrlContext } from "./integer-url-codec.js";

export const CONTEXT_WIDTHS = [128 ** 3, 128 ** 4, 128 ** 5];
const SCALE = 4096;
export const WEIGHT_SCALE = 64;

export function deltaDistribution(entries, parent) {
  const preferred = new Uint8Array(SUFFIX_END);
  let weight = WEIGHT_SCALE, remainingParent = parent.total;
  for (const [symbol, probability] of entries) {
    preferred[symbol] = probability;
    weight -= probability;
    remainingParent -= parent.frequencies[symbol];
  }

  const starts = new Uint16Array(SUFFIX_END), frequencies = new Uint16Array(SUFFIX_END);
  let remainingCumulative = 0, explicitCumulative = 0, previous = 0;
  const denominator = WEIGHT_SCALE * remainingParent;
  for (let symbol = 0; symbol < SUFFIX_END; symbol++) {
    if (preferred[symbol]) explicitCumulative += preferred[symbol];
    else remainingCumulative += parent.frequencies[symbol];
    const cumulative = explicitCumulative * remainingParent + remainingCumulative * weight;
    const end = symbol + 1 + Math.floor((SCALE - SUFFIX_END) * cumulative / denominator);
    starts[symbol] = previous;
    frequencies[symbol] = end - previous;
    previous = end;
  }
  return { starts, frequencies, total: SCALE, symbolAt: suffixSymbolAt };
}

export function loadCompactContexts(encoded) {
  const bytes = decodeOutput(encoded);
  const tables = [];
  let offset = 0;
  function read() {
    let value = 0, scale = 1;
    for (let i = 0; i < 5 && offset < bytes.length; i++) {
      const byte = bytes[offset++];
      value += (byte & 127) * scale;
      if (byte < 128) return value;
      scale *= 128;
    }
    throw new Error("Invalid compact URL model");
  }
  for (const width of CONTEXT_WIDTHS) {
    const table = new Map(), count = read();
    let key = 0;
    for (let i = 0; i < count; i++) {
      key += read();
      const entries = [];
      let symbol, weight;
      do {
        symbol = bytes[offset++];
        weight = bytes[offset++];
        if (!weight || (symbol & 127) >= SUFFIX_END) throw new Error("Invalid compact URL model entry");
        entries.push([symbol & 127, weight]);
      } while (symbol < 128);
      table.set(key, deltaDistribution(entries, resolveIntegerUrlContext(key % (128 ** 2))));
    }
    if (count) tables.unshift({ width, table });
  }
  if (offset !== bytes.length) throw new Error("Unexpected compact URL model data");
  return history => {
    for (const { width, table } of tables) {
      const context = table.get(history % width);
      if (context) return context;
    }
    return resolveIntegerUrlContext(history % (128 ** 2));
  };
}
