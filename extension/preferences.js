const DEFAULTS = Object.freeze({ mode: "auto", askBeforeOpening: false, useCurrentPage: true });
const MODES = new Set(["auto", "unicode"]);

export async function readPreferences() {
  const saved = await chrome.storage.local.get(DEFAULTS);
  return {
    mode: MODES.has(saved.mode) ? saved.mode : DEFAULTS.mode,
    askBeforeOpening: saved.askBeforeOpening === true,
    useCurrentPage: saved.useCurrentPage !== false
  };
}

export function savePreferences(preferences) {
  return chrome.storage.local.set(preferences);
}
