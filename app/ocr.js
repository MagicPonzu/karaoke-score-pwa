import { OCR_CONFIG } from "./ocr-config.js";
import { rectifyWowPanel, wowPanelSource } from "./wow-layout.js";
import { screenCrop } from "./vision.js";
import { readPhoto } from "./screen-ocr.js";
// Encoding can finish after the deadline. Check again at dispatch so a stopped
// Tesseract worker never receives a new request from that suspended operation.
export function guardOcrWorker(worker, check) {
  return Object.fromEntries(
    ["setParameters", "recognize"].map((method) => [
      method,
      (...args) => {
        check();
        return worker[method](...args);
      },
    ]),
  );
}
export function createOcrCandidateCollector() {
  let value = null,
    complete = false;
  return {
    partial(partial) {
      if (!partial || complete) return;
      const fields = Object.fromEntries(
        ["title", "artist", "date", "score"].map((k) => [
          k,
          partial[k] || value?.[k] || "",
        ]),
      );
      value = { ...value, ...partial, ...fields, unknown: true };
    },
    complete(candidate) {
      value = candidate;
      complete = true;
    },
    get value() {
      return value;
    },
  };
}
export async function recognize(
  file,
  signal,
  onProgress,
  onDecoded = () => {},
  { captureDate = "" } = {},
) {
  let worker,
    objectURL,
    timeout,
    image,
    hash = null,
    finished = false;
  const started = performance.now(),
    empty = { title: "", artist: "", date: "", score: "" };
  const stop = () => worker?.terminate().catch(() => {});
  const aborted = () => {
    if (signal.aborted || finished) {
      stop();
      throw new DOMException("中止しました", "AbortError");
    }
  };
  const candidates = createOcrCandidateCollector();
  const checkpoint = (partial) => {
    aborted();
    candidates.partial(partial);
  };
  checkpoint.remainingMs = () =>
    OCR_CONFIG.timeoutMs - (performance.now() - started);
  let rejectAbort;
  const onAbort = () => {
    stop();
    rejectAbort?.(new DOMException("中止しました", "AbortError"));
  };
  signal.addEventListener("abort", onAbort, { once: true });
  const result = (values, timedOut = false) => ({
    ...values,
    date: captureDate || values.date,
    sourceHash: hash,
    parserVersion: values.parserVersion || OCR_CONFIG.fallbackParserVersion,
    elapsedMs: Math.round(performance.now() - started),
    ...(timedOut ? { unknown: true, timedOut: true } : {}),
  });
  try {
    const task = (async () => {
      aborted();
      objectURL = URL.createObjectURL(file);
      image = new Image();
      image.src = objectURL;
      await image.decode();
      aborted();
      onDecoded();
      const scale = Math.min(
          1,
          OCR_CONFIG.maxImageSide /
            Math.max(image.naturalWidth, image.naturalHeight),
        ),
        canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height),
        region = screenCrop(pixels);
      const cropFromSource = ({ left, top, width, height }) => {
        const zoom = Math.min(
          1,
          OCR_CONFIG.maxImageSide / Math.max(width, height),
        );
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(width * zoom));
        canvas.height = Math.max(1, Math.round(height * zoom));
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(
          image,
          left,
          top,
          width,
          height,
          0,
          0,
          canvas.width,
          canvas.height,
        );
        return ctx.getImageData(0, 0, canvas.width, canvas.height);
      };
      const panelSource = wowPanelSource(
        pixels,
        image.naturalWidth,
        image.naturalHeight,
      );
      const wowImage =
        panelSource &&
        rectifyWowPanel(cropFromSource(panelSource), panelSource.corners);
      let detailImage = null;
      if (
        region &&
        (pixels.height > pixels.width ||
          Math.max(image.naturalWidth, image.naturalHeight) >
            OCR_CONFIG.maxImageSide)
      ) {
        const left = Math.floor(region.left * image.naturalWidth),
          top = Math.floor(region.top * image.naturalHeight),
          width = Math.min(
            image.naturalWidth - left,
            Math.ceil(region.width * image.naturalWidth),
          ),
          height = Math.min(
            image.naturalHeight - top,
            Math.ceil(region.height * image.naturalHeight),
          );
        detailImage = cropFromSource({ left, top, width, height });
      }
      image.src = "";
      hash = Array.from(
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
        ),
        (b) => b.toString(16).padStart(2, "0"),
      ).join("");
      aborted();
      const base = new URL("./vendor/", location.href).href;
      worker = await Tesseract.createWorker([...OCR_CONFIG.languages], 1, {
        workerPath: base + "worker.min.js",
        corePath: base + "core/",
        langPath: base + "lang/",
        workerBlobURL: false,
        cacheMethod: "none",
        logger: (m) => onProgress(m.status),
      });
      aborted();
      const encode = (im) => {
        const c = document.createElement("canvas");
        c.width = im.width;
        c.height = im.height;
        c.getContext("2d").putImageData(
          new ImageData(im.data, im.width, im.height),
          0,
          0,
        );
        return c;
      };
      const values = await readPhoto(
        guardOcrWorker(worker, aborted),
        pixels,
        encode,
        onProgress,
        checkpoint,
        {
          detailImage,
          wowImage,
          captureDate,
          onCandidate: (values) => {
            if (!finished) candidates.complete(values);
          },
        },
      );
      aborted();
      return result(values);
    })();
    const limit = new Promise((resolve, reject) => {
      rejectAbort = reject;
      timeout = setTimeout(
        () => {
          finished = true;
          stop();
          resolve(result(candidates.value || empty, true));
        },
        Math.max(1, checkpoint.remainingMs()),
      );
    });
    return await Promise.race([task, limit]);
  } finally {
    finished = true;
    clearTimeout(timeout);
    signal.removeEventListener("abort", onAbort);
    stop();
    if (image) image.src = "";
    if (objectURL) URL.revokeObjectURL(objectURL);
  }
}
