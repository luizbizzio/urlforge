import { errorMessageKey, message } from "../src/web/messages.js";
import { createQrArtifacts, renderQrPngBlob } from "../src/web/qr.js";
import { QR_MAX_LINK_CHARACTERS } from "../src/web/config.js";
import { readPreferences, savePreferences } from "./preferences.js";

const PNG_SIZE = 1024;
const TYPING_PAUSE_MS = 600;
const elements = Object.fromEntries([...document.querySelectorAll("[id]")].map(element => [element.id, element]));
const modes = [...document.querySelectorAll("[name=mode]")];
const selected = name => document.querySelector(`[name=${name}]:checked`).value;
const { "url-input": urlInput, "ask-before-opening": confirmation, "use-current-page": useCurrentPage } = elements;
let pageUrl = null;
let shortUrl = null;
let qr = null;
let qrOpen = false;
let qrPreviewUrl = null;
let shortLinks = null;
let errorTimer;
const copyLabels = {
  link: { element: elements["copy-label"], key: "copyLabel" },
  qr: { element: elements["qr-copy-label"], key: "copyQrLabel" }
};

function setStatus(text, type = "success") {
  clearTimeout(errorTimer);
  elements.status.textContent = text;
  elements.status.className = `status ${type}`;
  elements.status.hidden = !text;
}

function setCopied(label, copied) {
  clearTimeout(label.timer);
  label.element.textContent = message(copied ? "copiedLabel" : label.key);
  if (copied) label.timer = setTimeout(setCopied, 1500, label, false);
}

// The panel stays open while the link changes, so its code always matches.
function renderQr() {
  setCopied(copyLabels.qr, false);
  if (qrPreviewUrl) URL.revokeObjectURL(qrPreviewUrl);
  qr = qrPreviewUrl = null;
  if (qrOpen && shortUrl && !elements["qr-button"].disabled) {
    try {
      qr = createQrArtifacts(shortUrl);
      qrPreviewUrl = URL.createObjectURL(new Blob([qr.svg], { type: "image/svg+xml" }));
      elements["qr-preview"].src = qrPreviewUrl;
    } catch { setStatus(message("qrFailure"), "error"); }
  }
  elements["qr-panel"].hidden = !qr;
  elements["qr-button"].setAttribute("aria-expanded", String(Boolean(qr)));
}

function renderResult(result) {
  shortUrl = result?.shortUrl ?? null;
  elements.result.hidden = !result;
  setCopied(copyLabels.link, false);
  setStatus("");
  if (result) {
    elements["short-url"].value = shortUrl;
    elements.savings.textContent = message(result.savedCharacters >= 0 ? "savingsShort" : "noSavingsShort", {
      from: result.originalCharacters,
      to: result.finalShortUrlCharacters,
      percent: Math.abs(result.savingsPercent).toFixed(0)
    });
    elements["unicode-note"].hidden = selected("mode") !== "unicode";
    elements["qr-button"].disabled = result.finalShortUrlCharacters > QR_MAX_LINK_CHARACTERS;
  }
  renderQr();
}

async function compress({ typing = false } = {}) {
  elements["use-page-button"].hidden = !pageUrl || urlInput.value === pageUrl;
  if (!urlInput.value.trim()) return renderResult(null);
  try {
    // The popup paints before the codec and its models load.
    shortLinks ??= import("./short-link.js");
    const { createShortLink } = await shortLinks;
    // The fields may have changed while the codec was loading.
    if (!urlInput.value.trim()) return;
    renderResult(createShortLink(urlInput.value, { mode: selected("mode"), askBeforeOpening: confirmation.checked }));
  } catch (error) {
    renderResult(null);
    const showError = () => setStatus(message(errorMessageKey(error)), "error");
    if (typing) errorTimer = setTimeout(showError, TYPING_PAUSE_MS);
    else showError();
  }
}

async function usePage() {
  urlInput.value = pageUrl;
  await compress();
  // Enter is ready to copy after opening the popup from the keyboard.
  if (shortUrl) elements["copy-button"].focus();
}

function savePopupPreferences() {
  savePreferences({ mode: selected("mode"), askBeforeOpening: confirmation.checked, useCurrentPage: useCurrentPage.checked });
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(shortUrl);
    setCopied(copyLabels.link, true);
  } catch {
    elements["short-url"].select();
    setStatus(message("copyFailure"), "error");
  }
}

async function copyQr() {
  try {
    // Apps paste a PNG as an image. Few accept SVG images, so its code goes as text.
    if (selected("qr-format") === "svg") await navigator.clipboard.writeText(qr.svg);
    else await navigator.clipboard.write([new ClipboardItem({ "image/png": renderQrPngBlob(qr.model, PNG_SIZE) })]);
    setCopied(copyLabels.qr, true);
  } catch { setStatus(message("qrCopyFailure"), "error"); }
}

async function saveQr() {
  try {
    if (selected("qr-format") === "svg") download(new Blob([qr.svg], { type: "image/svg+xml" }), "url-forge-qr.svg");
    else download(await renderQrPngBlob(qr.model, PNG_SIZE), "url-forge-qr.png");
  } catch { setStatus(message("qrFailure"), "error"); }
}

function download(blob, filename) {
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(blob);
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}

for (const option of [...modes, confirmation]) {
  option.addEventListener("change", () => { savePopupPreferences(); compress(); });
}
useCurrentPage.addEventListener("change", savePopupPreferences);
urlInput.addEventListener("input", () => compress({ typing: true }));
elements["use-page-button"].addEventListener("click", usePage);
urlInput.addEventListener("keydown", async event => {
  if (event.key !== "Enter") return;
  // Enter can arrive before the first link is ready.
  await compress();
  if (shortUrl) copyLink();
});
elements["copy-button"].addEventListener("click", copyLink);
elements["qr-button"].addEventListener("click", () => { qrOpen = !qrOpen; renderQr(); });
elements["qr-copy-button"].addEventListener("click", copyQr);
elements["qr-save-button"].addEventListener("click", saveQr);

const [preferences, [tab]] = await Promise.all([
  readPreferences(),
  chrome.tabs.query({ active: true, currentWindow: true })
]);
for (const option of modes) option.checked = option.value === preferences.mode;
confirmation.checked = preferences.askBeforeOpening;
useCurrentPage.checked = preferences.useCurrentPage;
if (/^https?:/i.test(tab?.url ?? "")) pageUrl = tab.url;
if (pageUrl && preferences.useCurrentPage) {
  await usePage();
} else {
  elements["use-page-button"].hidden = !pageUrl;
  if (preferences.useCurrentPage) setStatus(message("unsupportedPage"));
  urlInput.focus();
}
