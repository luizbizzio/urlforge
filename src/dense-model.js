import frozen from "./dense-v1.json" with { type: "json" };
import forwardModel from "./forward-v1.json" with { type: "json" };
import { profileDistribution } from "./integer-url-model.js";

export const routeList = frozen.paths;
export const hostList = frozen.hosts;
export const pathWords = frozen.words;

function resolver(frozen) {
  const levels = [];
  let bytes;
  function read(p) {
    let n = 0, scale = 1;
    while (p.i < bytes.length) {
      const b = bytes[p.i++];
      n += (b & 127) * scale;
      if (b < 128) return n;
      scale *= 128;
    }
    throw new Error("Missing dense model data");
  }
  function load() {
    const data = frozen.data.replaceAll("-", "+").replaceAll("_", "/");
    const raw = atob(data);
    bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const p = {i:0};
    for (let depth = 0; depth <= 7; depth++) {
      const table = new Map(), mod = 128 ** depth;
      let key = 0;
      for (let i = read(p); i > 0; i--) {
        key += read(p);
        table.set(key, p.i);
        read(p);
        for (let j = read(p); j > 0; j--) { read(p); read(p); }
      }
      levels.push({ table, mod });
    }
    if (p.i !== bytes.length) throw new Error("Trailing dense data");
  }
  function get(history, depth) {
    const { table, mod } = levels[depth];
    const row = table.get(history % mod);
    if (!row) return get(history, depth - 1);
    if (typeof row !== "number") return row;
    const parent = depth ? get(history, depth - 1) : null;
    const cursor = {i: row};
    const total = read(cursor), size = read(cursor);
    const counts = new Uint32Array(94);
    let kept = 0;
    for (let i = 0; i < size; i++) {
      const symbol = read(cursor), count = read(cursor);
      counts[symbol] = count;
      kept += count;
    }
    const prior = total - kept + 5 + size * 1.2;
    const freq = [];
    let cumulative = 0, previous = 0;
    for (let s = 0; s < 94; s++) {
      const probability = parent ? parent.frequencies[s] / 4096 : 1 / 94;
      cumulative += counts[s] + prior * probability;
      const end = s === 93 ? 4096 : s + 1 + Math.floor(4002 * cumulative / (kept + prior));
      freq.push(end - previous);
      previous = end;
    }
    const result = profileDistribution(freq);
    table.set(history % mod, result);
    return result;
  }

  return function resolve(history) {
    if (!levels.length) load();
    return get(history, 7);
  };
}
export const resolveDense = resolver(frozen);
export const resolveForward = resolver(forwardModel);
