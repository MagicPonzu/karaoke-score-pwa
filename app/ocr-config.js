// OCR accuracy work is on hold at the user's request.
// These values preserve 0.5.0 behavior. Recognition algorithms live in the layout modules.
export const OCR_CONFIG = Object.freeze({
  maxImageSide: 2200,
  timeoutMs: 30000,
  languages: Object.freeze(["jpn", "eng"]),
  fallbackParserVersion: "photo-0.4",
});
