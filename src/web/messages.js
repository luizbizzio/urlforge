const messages = {
  byteCounter: "{used} / {limit} bytes",
  charsUnit: "{count} characters",
  savingsValue: "{count} characters ({percent}%)",
  noSavingsValue: "{count} more characters ({percent}%)",
  savingsShort: "{from} → {to} characters, {percent}% shorter",
  noSavingsShort: "{from} → {to} characters, {percent}% longer",
  compareValue: "{count} characters ({change}%)",
  hamrUnsupported: "Cannot keep this URL",
  copySuccess: "Link copied.",
  copyLabel: "Copy",
  copyQrLabel: "Copy QR",
  copiedLabel: "Copied ✓",
  copyFailure: "The link could not be copied automatically.",
  compressionSuccess: "URL compressed locally.",
  errorInvalidUrl: "Enter a complete, valid URL.",
  errorScheme: "Only HTTP and HTTPS URLs are accepted.",
  errorCredentials: "URLs containing a username or password are not accepted.",
  errorInputLimit: "The URL exceeds the 8,192 UTF-8 byte limit.",
  errorPayloadLimit: "The result exceeds the codec's safe limits.",
  errorGeneric: "This URL could not be compressed safely.",
  noPageAddress: "This page has no web address to share.",
  unsupportedPage: "This page has no web address to share. Paste a link instead.",
  qrTooLong: "The link was created, but QR code is unavailable above 2,000 characters.",
  qrCopyFailure: "The QR code could not be copied. Save it instead.",
  qrFailure: "A reliable QR code could not be generated for this link.",
};

export function message(key, values = {}) {
  return Object.entries(values).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    messages[key]
  );
}

export const errorMessageKey = error => {
  const code = error?.code;
  if (code === "INVALID_URL") return "errorInvalidUrl";
  if (code === "INVALID_SCHEME") return "errorScheme";
  if (code === "CREDENTIALS" || code === "UNSUPPORTED_URL") return "errorCredentials";
  if (code === "INPUT_LIMIT" || code === "INPUT_URL_TOO_LARGE") return "errorInputLimit";
  if (["PAYLOAD_TOO_LARGE", "ENCODED_PAYLOAD_TOO_LARGE", "URL_TOO_LARGE", "DECODE_BUDGET_EXCEEDED"].includes(code)) return "errorPayloadLimit";
  return "errorGeneric";
};
