import { isExactPayload, MetaCodecError, tryDecompress as tryLegacy } from "../meta-codec.js";
import { isCompactFragment } from "../output-encoding.js";
import { INPUT_URL_MAX_BYTES, QR_MAX_LINK_CHARACTERS, resolvePublicConfig } from "./config.js";
import { readLinkFragment } from "./link-fragment.js";
import { errorMessageKey, message } from "./messages.js";
import { createQrArtifacts, QrCodeError, renderQrPngBlob } from "./qr.js";
import { readShortcutDestination } from "./shortcut.js";

const elements = Object.fromEntries([...document.querySelectorAll("[id]")].map(element => [element.id, element]));
const encoder = new TextEncoder();
const config = resolvePublicConfig(import.meta.env, window.location);
const root = document.documentElement;
const basePath = import.meta.env.BASE_URL;
const shortcutPath = `${basePath}compress`;
const incomingDestination = readShortcutDestination(window.location, basePath);
const isShortcutPage = incomingDestination !== null || window.location.pathname.replace(/\/$/, "").toLowerCase() === shortcutPath.toLowerCase();
const modeOptions = [...document.querySelectorAll("[name=mode]")];
const selectedMode = () => modeOptions.find(option => option.checked).value;
const confirmationOption = elements["ask-before-opening"];
const confirmationPreferenceKey = "urlforge-ask-before-opening";
const modePreferenceKey = "urlforge-mode";
let currentResult = null, currentComparison = null, currentQr = null, qrPreviewUrl = null;
let compressionRequest = 0;
let hasSubmitted = false;
let isCompressing = false;

function readPreference(key) {
  try { return window.localStorage.getItem(key); }
  catch { return null; }
}

function savePreference(key, value) {
  try { window.localStorage.setItem(key, value); }
  catch { /* Both controls still work without persistent storage. */ }
}

// Restore only modes offered by this version, before the shortcut auto-submits.
const savedMode = readPreference(modePreferenceKey);
const savedOption = modeOptions.find(option => option.value === savedMode);
if (savedOption) savedOption.checked = true;
confirmationOption.checked = readPreference(confirmationPreferenceKey) === "true";

function setStatus(key, type = "success") {
  const text = message(key);
  const className = `status ${type}`;
  if (elements.status.textContent !== text) elements.status.textContent = text;
  if (elements.status.className !== className) elements.status.className = className;
  if (elements.status.hidden) elements.status.hidden = false;
}

function clearStatus() { elements.status.hidden = true; elements.status.textContent = ""; }

function renderCounter() {
  const used = encoder.encode(elements["url-input"].value).length;
  elements["byte-counter"].textContent = message("byteCounter", { used, limit: INPUT_URL_MAX_BYTES });
  elements["byte-counter"].classList.toggle("over-limit", used > INPUT_URL_MAX_BYTES);
}

const formatTime = ms => ms < 0.1 ? "<0.1 ms" : `${ms.toFixed(1)} ms`;

function renderResult() {
  if (!currentResult) return;
  elements["short-url"].value = currentResult.shortUrl;
  elements["unicode-note"].hidden = currentResult.mode !== "unicode";
  elements["final-chars"].textContent = message("charsUnit", { count: currentResult.finalShortUrlCharacters });
  elements["compression-time"].textContent = formatTime(currentResult.compressionMs);
  const savingKey = currentResult.savedCharacters >= 0 ? "savingsValue" : "noSavingsValue";
  elements["saved-chars"].textContent = message(savingKey, { count: Math.abs(currentResult.savedCharacters), percent: Math.abs(currentResult.savingsPercent).toFixed(1) });
  const qrTooLong = currentResult.finalShortUrlCharacters > QR_MAX_LINK_CHARACTERS;
  elements["qr-button"].disabled = qrTooLong;
  elements["qr-limit-message"].hidden = !qrTooLong;
  elements["qr-limit-message"].textContent = qrTooLong ? message("qrTooLong") : "";
  elements.result.hidden = false;
}

// The panel stays open while the URL or mode changes, until it is closed.
async function renderComparison() {
  const isOpen = elements["compare-button"].getAttribute("aria-expanded") === "true";
  const result = currentResult;
  if (!isOpen || !result) {
    elements.compare.hidden = true;
    return;
  }
  const { compareModes, withLinkConfirmation } = await import("./url-service.js");
  if (currentResult !== result) return;
  const { normalizedUrl, originalCharacters } = result;
  // Changing an option keeps the times already measured for this URL.
  if (currentComparison?.url !== normalizedUrl) {
    currentComparison = { url: normalizedUrl, links: compareModes(normalizedUrl, config.shortUrlBase) };
  }
  const rows = [...elements.compare.querySelectorAll("[data-compare]")].map(row => {
    const mode = row.dataset.compare;
    const link = currentComparison.links[mode];
    if (mode === "original") return { row, mode, count: originalCharacters, address: normalizedUrl };
    if (!link) return { row, mode, count: 0, address: "" };
    const { shortUrl, finalShortUrlCharacters: count, savingsPercent } = withLinkConfirmation(link, config.shortUrlBase, confirmationOption.checked);
    return { row, mode, count, address: shortUrl, savingsPercent, time: formatTime(link.compressionMs) };
  });
  const longest = Math.max(...rows.map(({ count }) => count));
  for (const { row, mode, count, address, savingsPercent, time = "" } of rows) {
    const [, summary, bar, code, timing] = row.children;
    if (!count) summary.textContent = message("hamrUnsupported");
    else if (mode === "original") summary.textContent = message("charsUnit", { count });
    else summary.textContent = message("compareValue", { count, change: `${savingsPercent > 0 ? "−" : "+"}${Math.abs(savingsPercent).toFixed(1)}` });
    bar.style.width = `${count / longest * 100}%`;
    code.textContent = address;
    timing.textContent = time;
    row.classList.toggle("selected", mode === result.mode);
  }
  elements.compare.hidden = false;
}

function resetResult() {
  currentResult = null;
  elements.compare.hidden = true;
  elements.result.hidden = true;
}

function releaseQr() {
  if (qrPreviewUrl) URL.revokeObjectURL(qrPreviewUrl);
  qrPreviewUrl = null; currentQr = null; elements["qr-panel"].hidden = true; elements["qr-preview"].removeAttribute("src");
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob), anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename; anchor.hidden = true;
  document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

async function handleRedirect() {
  const hash = window.location.hash;
  const hasPayload = Boolean(hash);
  elements["app-view"].hidden = hasPayload;
  elements["redirect-view"].hidden = true;
  elements["redirect-confirmation"].hidden = true;
  elements["redirect-continue"].removeAttribute("href");
  delete root.dataset.entryReady;
  if (!hasPayload) {
    delete root.dataset.entry;
    // With data saving on, wait until the URL field is used.
    if (!navigator.connection?.saveData) prepareCompression();
    return;
  }
  root.dataset.entry = "redirect";
  elements["redirect-back"].hidden = true;
  try {
    const { payload, askBeforeOpening } = readLinkFragment(hash);
    const decode = payload.includes("(") || isExactPayload(payload) || isCompactFragment(payload) ? (await import("../url-codec.js")).tryDecompress : tryLegacy;
    if (window.location.hash !== hash) return;
    const result = decode(payload);
    if (result.ok) {
      if (askBeforeOpening) {
        const destination = new URL(result.value);
        elements["redirect-title"].textContent = "Continue to this site?";
        elements["redirect-description"].textContent = "Check the destination before opening this link.";
        elements["redirect-host"].textContent = destination.host;
        elements["redirect-url"].textContent = result.value;
        elements["redirect-continue"].href = result.value;
        elements["redirect-confirmation"].hidden = false;
        showRedirectCard();
        elements["redirect-title"].focus({ preventScroll: true });
      } else {
        window.location.replace(result.value);
      }
      return;
    }
  } catch {
    if (window.location.hash !== hash) return;
  }
  elements["redirect-title"].textContent = "This link could not be opened";
  elements["redirect-description"].textContent = "The payload is invalid, corrupted, or exceeds the safe limits.";
  elements["redirect-back"].hidden = false;
  showRedirectCard();
}

function showRedirectCard() {
  elements["redirect-view"].hidden = false;
  root.dataset.entryReady = "";
}

// Load the models and run the encoder on sample URLs in short idle slices, so
// the first compression is already fast. Visits that only open a link skip this.
const WARM_UP_URLS = [
  "https://example.com/",
  "https://www.example.com/articles/2026/how-it-works?id=12345&utm_source=news#top",
  "https://github.com/example/project/issues/42"
];
const whenIdle = window.requestIdleCallback
  ? callback => window.requestIdleCallback(callback, { timeout: 300 })
  : callback => setTimeout(callback, 16);
let preparing = false;
let prepared = false;
function prepareCompression() {
  if (preparing || prepared || isCompressing) return;
  preparing = true;
  import("./url-service.js").then(async ({ prepareCompressionStep, createCompressionResult }) => {
    const samples = [...WARM_UP_URLS];
    let modelsReady = false;
    while (true) {
      const deadline = await new Promise(whenIdle);
      if (isCompressing || elements["app-view"].hidden) return;
      if (modelsReady) {
        // Unicode runs the same encoder as the default mode, then its own step.
        createCompressionResult(samples.shift(), config.shortUrlBase, "unicode");
        if (samples.length) continue;
        prepared = true;
        return;
      }
      const stop = performance.now() + 5;
      do modelsReady = prepareCompressionStep("auto");
      while (!modelsReady && performance.now() < stop && (!deadline || deadline.timeRemaining() > 1));
    }
  }).catch(() => {
    // The normal submit path handles module loading errors.
  }).finally(() => {
    preparing = false;
  });
}

elements["url-input"].addEventListener("focus", prepareCompression);
elements["example-button"].addEventListener("click", () => {
  elements["url-input"].value = "https://en.wikipedia.org/wiki/List_of_Internet_top-level_domains";
  renderCounter();
  elements["compress-form"].requestSubmit();
});
function recompressWithOptions() {
  if (hasSubmitted && elements["url-input"].value.trim()) elements["compress-form"].requestSubmit();
}

for (const option of modeOptions) option.addEventListener("change", () => {
  savePreference(modePreferenceKey, option.value);
  recompressWithOptions();
});
confirmationOption.addEventListener("change", () => {
  savePreference(confirmationPreferenceKey, String(confirmationOption.checked));
  recompressWithOptions();
});
elements["url-input"].addEventListener("input", () => {
  if (elements["url-input"].value) prepareCompression();
  hasSubmitted = false;
  isCompressing = false;
  compressionRequest++;
  resetResult();
  clearStatus();
  releaseQr();
  renderCounter();
});
elements["compress-form"].addEventListener("submit", async event => {
  event.preventDefault();
  hasSubmitted = true;
  isCompressing = true;
  const request = ++compressionRequest;
  const input = elements["url-input"].value;
  const mode = selectedMode();
  const askBeforeOpening = confirmationOption.checked;
  try {
    const { createCompressionResult, withLinkConfirmation } = await import("./url-service.js");
    if (request !== compressionRequest || input !== elements["url-input"].value) return;
    const result = !event.submitter && currentResult?.input === input && currentResult.mode === mode
      ? withLinkConfirmation(currentResult, config.shortUrlBase, askBeforeOpening)
      : { ...createCompressionResult(input, config.shortUrlBase, mode, { askBeforeOpening, measureTime: true }), input, mode };
    const linkChanged = currentResult?.shortUrl !== result.shortUrl;
    currentResult = result;
    if (linkChanged) releaseQr();
    renderResult();
    if (isShortcutPage && elements["compress-form"].hidden) elements["edit-shortcut-button"].hidden = false;
    setStatus("compressionSuccess");
    renderComparison();
  } catch (error) {
    if (request !== compressionRequest || input !== elements["url-input"].value) return;
    resetResult();
    releaseQr();
    elements["compress-form"].hidden = false;
    const normalizedError = error?.name === "UrlInputError" || error instanceof MetaCodecError ? error : { code: "COMPRESSION_FAILED" };
    setStatus(errorMessageKey(normalizedError), "error");
    renderCounter();
  } finally {
    if (request === compressionRequest) {
      isCompressing = false;
      if (isShortcutPage) root.dataset.entryReady = "";
    }
  }
});

elements["edit-shortcut-button"].addEventListener("click", () => {
  elements["edit-shortcut-button"].hidden = true;
  elements["compress-form"].hidden = false;
  elements["url-input"].focus();
});

elements["clear-button"].addEventListener("click", () => {
  hasSubmitted = false;
  isCompressing = false;
  compressionRequest++;
  if (isShortcutPage) window.history.replaceState(null, "", shortcutPath);
  elements["url-input"].value = "";
  resetResult();
  clearStatus();
  releaseQr();
  renderCounter();
  elements["url-input"].focus();
});

elements["copy-button"].addEventListener("click", async () => {
  if (isCompressing || !currentResult) return;
  const result = currentResult;
  try {
    await navigator.clipboard.writeText(result.shortUrl);
    if (currentResult === result && !isCompressing) setStatus("copySuccess");
  } catch {
    if (currentResult !== result || isCompressing) return;
    elements["short-url"].select();
    setStatus("copyFailure", "error");
  }
});
elements["open-button"].addEventListener("click", () => {
  if (!isCompressing && currentResult) window.open(currentResult.shortUrl, "_blank", "noopener,noreferrer");
});

elements["qr-button"].addEventListener("click", () => {
  if (isCompressing || !currentResult) return;
  try {
    currentQr = createQrArtifacts(currentResult.shortUrl);
    if (qrPreviewUrl) URL.revokeObjectURL(qrPreviewUrl);
    qrPreviewUrl = URL.createObjectURL(new Blob([currentQr.svg], { type: "image/svg+xml" }));
    elements["qr-preview"].src = qrPreviewUrl;
    elements["qr-panel"].hidden = false;
    elements["qr-panel"].scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (error) { setStatus(error instanceof QrCodeError && error.code === "QR_TOO_LONG" ? "qrTooLong" : "qrFailure", "error"); }
});

elements["compare-button"].addEventListener("click", async () => {
  if (isCompressing || !currentResult) return;
  const open = elements["compare-button"].getAttribute("aria-expanded") !== "true";
  elements["compare-button"].setAttribute("aria-expanded", String(open));
  await renderComparison();
  if (open) elements.compare.scrollIntoView({ behavior: "smooth", block: "nearest" });
});

elements["download-svg"].addEventListener("click", () => downloadBlob(new Blob([currentQr.svg], { type: "image/svg+xml" }), "url-forge-qr.svg"));
elements["download-png"].addEventListener("click", async () => {
  try { downloadBlob(await renderQrPngBlob(currentQr.model, Number(elements["qr-size"].value)), "url-forge-qr.png"); }
  catch { setStatus("qrFailure", "error"); }
});

if (isShortcutPage) {
  root.dataset.entry = "shortcut";
  document.title = "Compress a link · URLForge";
  elements["shortcut-options"].append(elements["mode-option"], elements["confirmation-option"]);
  elements["shortcut-options"].hidden = false;
  if (incomingDestination !== null) window.history.replaceState({ urlForgeShortcut: incomingDestination }, "", shortcutPath);
  const destination = window.history.state?.urlForgeShortcut;
  if (typeof destination === "string") {
    elements["url-input"].value = destination;
    elements["compress-form"].hidden = true;
    elements["compress-form"].requestSubmit();
  } else {
    root.dataset.entryReady = "";
  }
} else {
  handleRedirect();
  window.addEventListener("hashchange", handleRedirect);
}
renderCounter();
