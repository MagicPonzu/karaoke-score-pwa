// Shared on-device OCR limits. Recognition algorithms live in the layout modules.
export const OCR_CONFIG = Object.freeze({
  maxImageSide: 2200,
  timeoutMs: 30000,
  languages: Object.freeze(["jpn", "eng"]),
  fallbackParserVersion: "photo-0.7",
});
