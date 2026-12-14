import {
  colorRegion,
  components,
  cropRegion,
  detectScreen,
  rectify,
} from "./vision.js";
import { localTextContrast, textRegion } from "./region-text.js";
import {
  cleanUpperText,
  readUpperScreen,
  upperDate,
  upperScore,
} from "./upper-layout.js";
export function findWowPanel(
  image,
  blue = detectScreen(image, "blue", true, { portraitCrop: true }),
) {
  if (!blue) return null;
  const xs = blue.map((p) => p[0]),
    ys = blue.map((p) => p[1]);
  const left = Math.min(...xs),
    top = Math.min(...ys),
    w = Math.max(...xs) - left,
    h = Math.max(...ys) - top;
  if (w / h < 1.3 || w / h > 2.6 || w < 160) return null;
  const d = Math.max(2, Math.round(w * 0.007));
  const pixel = (x, y) => {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) return 0;
    const i = (y * image.width + x) * 4;
    return image.data[i + 1] * 0.8 + image.data[i + 2] * 0.2;
  };
  function line(horizontal, lo, hi, from, to) {
    const center = (from + to) / 2;
    let best;
    const step = Math.max(1, w / 380),
      sample = Math.max(1, w / 140);
    for (let offset = lo; offset <= hi; offset += step)
      for (let slope = -0.36; slope <= 0.36; slope += 0.009) {
        let strength = 0,
          hits = 0,
          n = 0;
        for (let t = from; t <= to; t += sample) {
          const v = offset + slope * (t - center),
            x = horizontal ? t : v,
            y = horizontal ? v : t;
          const a = pixel(x, y),
            minus = horizontal ? pixel(x, y - d) : pixel(x - d, y),
            plus = horizontal ? pixel(x, y + d) : pixel(x + d, y);
          const contrast = a - (minus + plus) / 2;
          n++;
          if (a > 100 && contrast > 13) {
            hits++;
            strength += Math.min(contrast, 65);
          }
        }
        const coverage = hits / n,
          rank = coverage + strength / n / 125;
        if (!best || rank > best.rank)
          best = { offset, center, slope, coverage, rank };
      }
    return best?.coverage > 0.5 ? best : null;
  }
  const topLine = line(
    true,
    top - h * 0.025,
    top + h * 0.27,
    left + w * 0.14,
    left + w * 0.59,
  );
  const bottom = line(
    true,
    top + h * 0.56,
    top + h * 0.82,
    left + w * 0.14,
    left + w * 0.59,
  );
  const l = line(
    false,
    left - w * 0.023,
    left + w * 0.15,
    top + h * 0.3,
    top + h * 0.67,
  );
  const r = line(
    false,
    left + w * 0.55,
    left + w * 0.82,
    top + h * 0.3,
    top + h * 0.67,
  );
  if (!topLine || !bottom || !l || !r) return null;
  const cross = (a, b) => {
    const y =
      (a.offset + a.slope * (b.offset - a.center - b.slope * b.center)) /
      (1 - a.slope * b.slope);
    return [b.offset + b.slope * (y - b.center), y];
  };
  const corners = [
    cross(topLine, l),
    cross(topLine, r),
    cross(bottom, r),
    cross(bottom, l),
  ];
  const [tl, tr, br, bl] = corners;
  const width = (tr[0] - tl[0] + (br[0] - bl[0])) / 2,
    height = (bl[1] - tl[1] + (br[1] - tr[1])) / 2;
  if (
    tr[0] <= tl[0] ||
    br[0] <= bl[0] ||
    bl[1] <= tl[1] ||
    br[1] <= tr[1] ||
    width / height < 1.35 ||
    width / height > 2.5 ||
    width < w * 0.51 ||
    width > w * 0.81 ||
    height < h * 0.47 ||
    corners.some(
      ([x, y]) => x < 0 || x >= image.width || y < 0 || y >= image.height,
    )
  )
    return null;
  return corners;
}

const boxes = {
  integer: [0.071, 0.304, 0.369, 0.456],
  fraction: [0.47, 0.449, 0.369, 0.321],
  dot: [0.418, 0.646, 0.066, 0.11],
  date: [0.397, 0.801, 0.166, 0.083],
  title: [0.061, 0.063, 0.74, 0.108],
  artist: [0.064, 0.199, 0.51, 0.077],
};
const entire = [0, 0, 1, 1];

// Average a few neighboring pixels to suppress stripes from photographing the display.
function smoothChannel(image, channel, weights = [1, 2, 3, 2, 1]) {
  const { width, height, data } = image;
  const row = new Uint8ClampedArray(width * height);
  const out = new Uint8ClampedArray(data.length).fill(255);
  const radius = (weights.length - 1) / 2;
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = 0; k < weights.length; k++) {
        const xx = Math.max(0, Math.min(width - 1, x + k - radius));
        sum += weights[k] * data[(y * width + xx) * 4 + channel];
      }
      row[y * width + x] = sum / total;
    }
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = 0; k < weights.length; k++) {
        const yy = Math.max(0, Math.min(height - 1, y + k - radius));
        sum += weights[k] * row[yy * width + x];
      }
      const i = (y * width + x) * 4;
      out[i] = out[i + 1] = out[i + 2] = sum / total;
    }
  return { width, height, data: out, channels: 4 };
}

function stretchChannel(image, channel, scale = 1, invert = true) {
  const { width, height } = image;
  let resized =
    scale === 1
      ? image
      : rectify(
          image,
          [
            [0, 0],
            [width - 1, 0],
            [width - 1, height - 1],
            [0, height - 1],
          ],
          Math.round(width * scale),
          Math.round(height * scale),
        );
  resized = smoothChannel(resized, channel, [1, 2, 1]);
  channel = 0;
  const hist = new Uint32Array(256);
  for (let i = channel; i < resized.data.length; i += 4)
    hist[resized.data[i]]++;
  const quantile = (share) => {
    let count = resized.width * resized.height * share;
    for (let value = 0; value < hist.length; value++) {
      count -= hist[value];
      if (count <= 0) return value;
    }
    return 255;
  };
  const low = quantile(0.02),
    high = quantile(0.97),
    span = Math.max(1, high - low);
  const pixels = colorRegion(resized, entire);
  const padding = 20;
  for (let y = padding; y < pixels.height - padding; y++)
    for (let x = padding; x < pixels.width - padding; x++) {
      const i = (y * pixels.width + x) * 4;
      const level = (255 * (pixels.data[i + channel] - low)) / span;
      pixels.data[i] =
        pixels.data[i + 1] =
        pixels.data[i + 2] =
          invert ? 255 - level : level;
    }
  return pixels;
}

const linearRgb = Float64Array.from({ length: 256 }, (_, value) => {
  const level = value / 255;
  return level <= 0.04045 ? level / 12.92 : ((level + 0.055) / 1.055) ** 2.4;
});
const labCurve = (level) =>
  level > 216 / 24389 ? Math.cbrt(level) : (level * (24389 / 27) + 16) / 116;
const inverseLabCurve = (level) =>
  level > 6 / 29 ? level ** 3 : ((116 * level - 16) * 27) / 24389;

// Stretch perceptual lightness while preserving color differences. The red
// channel then separates the pale strokes and their blue edges from the panel.
function artistContrast(image, whiteLevel = 100) {
  const { width, height } = image;
  const weights = [12, 20, 12];
  const red = smoothChannel(image, 0, weights).data;
  const green = smoothChannel(image, 1, weights).data;
  const blue = smoothChannel(image, 2, weights).data;
  const lightness = new Float32Array(width * height);
  const xOffset = new Float32Array(lightness.length);
  const zOffset = new Float32Array(lightness.length);
  const histogram = new Uint32Array(101);
  for (let i = 0; i < lightness.length; i++) {
    const r = linearRgb[red[i * 4]];
    const g = linearRgb[green[i * 4]];
    const b = linearRgb[blue[i * 4]];
    const y = labCurve(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
    lightness[i] = y * 116 - 16;
    xOffset[i] =
      labCurve((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047) - y;
    zOffset[i] =
      labCurve((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883) - y;
    histogram[Math.floor(lightness[i])]++;
  }
  const quantile = (count) =>
    histogram.findIndex((frequency) => (count -= frequency) <= 0);
  const pad = 20;
  const pixels = colorRegion(image, entire, pad);
  const black = quantile(
    (whiteLevel === 100 ? pixels.width * pixels.height : lightness.length) *
      0.02,
  );
  const white =
    whiteLevel === 100
      ? whiteLevel
      : quantile((lightness.length * whiteLevel) / 100);
  const range = Math.max(1, white - black);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const light = (((lightness[i] - black) * 100) / range + 16) / 116;
      const r =
        3.2404542 * 0.95047 * inverseLabCurve(light + xOffset[i]) -
        1.5371385 * inverseLabCurve(light) -
        0.4985314 * 1.08883 * inverseLabCurve(light + zOffset[i]);
      const value =
        255 * (r <= 0.0031308 ? 12.92 * r : 1.055 * r ** (1 / 2.4) - 0.055);
      const j = ((y + pad) * pixels.width + x + pad) * 4;
      pixels.data[j] = pixels.data[j + 1] = pixels.data[j + 2] = value;
    }
  return pixels;
}

function bestReading(reads, minimum) {
  const candidates = new Map();
  for (const { value, confidence } of reads) {
    if (!value || confidence < minimum) continue;
    const current = candidates.get(value) || { count: 0, total: 0 };
    current.count++;
    current.total += confidence;
    candidates.set(value, current);
  }
  const ranked = [...candidates].sort(
    ([, a], [, b]) => b.total + 24 * b.count - (a.total + 24 * a.count),
  );
  return ranked[0]?.[0] || "";
}

// The cyan fill above the metadata and below the score distinguishes this
// panel from the dark score cards used by the other readers.
function hasCyanPanel(image, corners) {
  const thumbnail = rectify(image, corners, 96, 54);
  for (const [from, to] of [
    [3, 10],
    [41, 44],
  ]) {
    let cyan = 0,
      total = 0;
    for (let y = from; y < to; y++)
      for (let x = 7; x < 85; x++) {
        const i = (y * thumbnail.width + x) * 4;
        const r = thumbnail.data[i],
          g = thumbnail.data[i + 1],
          b = thumbnail.data[i + 2];
        if (g > 85 && b > 110 && g > r * 1.18 && g > b * 0.52) cyan++;
        total++;
      }
    if (cyan / total < 0.72) return false;
  }
  return true;
}

export async function readWowPanel(
  worker,
  image,
  encode,
  progress,
  check,
  captureDate = "",
) {
  if (!image || (check.remainingMs?.() ?? Infinity) < 1700) return null;
  const recognize = async (pixels, whitelist = "", mode = "7") => {
    check();
    await worker.setParameters({
      tessedit_pageseg_mode: mode,
      tessedit_char_whitelist: whitelist,
      user_defined_dpi: "150",
      tessedit_enable_doc_dict: "0",
      classify_enable_learning: "0",
    });
    const { data } = await worker.recognize(
      await encode(pixels),
      {},
      { text: true, blocks: true },
    );
    check();
    return data;
  };
  const textFields = captureDate
    ? ["title", "artist"]
    : ["date", "title", "artist"];
  const result = {
    title: "",
    artist: "",
    date: captureDate,
    score: "",
    layout: "heart-bonus",
    unknown: true,
    supported: true,
    reviewLayout: true,
    parserVersion: "photo-0.8",
    path: "wow-panel",
    evidence: { score: false, title: false, artist: false, date: false },
    diagnostics: { results: {} },
  };
  progress("DAM Wowの総合点を読み取り中");
  const scoreParts = {};
  for (const field of ["integer", "fraction", "dot"]) {
    const box = boxes[field];
    const region = colorRegion(image, box, 0);
    const red = smoothChannel(region, 0),
      green = smoothChannel(region, 1);
    const reads = [];
    const half = rectify(
      region,
      [
        [0, 0],
        [region.width - 1, 0],
        [region.width - 1, region.height - 1],
        [0, region.height - 1],
      ],
      Math.round(region.width * 0.68),
      Math.round(region.height * 0.68),
    );
    const smaller = smoothChannel(half, 0);
    for (const [input, cutoff] of [
      [smaller, 145],
      [smaller, 158],
      [red, 140],
      [green, 180],
      [red, 163],
      [green, 200],
      [red, 125],
      [green, 165],
    ]) {
      if ((check.remainingMs?.() ?? Infinity) < 700) break;
      const pixels = cropRegion(input, entire, cutoff, 20);
      if (field === "dot") {
        if (input === smaller) continue;
        const dot = components(pixels).some(
          (c) =>
            c.h > region.height * 0.3 &&
            c.h < region.height * 0.72 &&
            c.w > region.width * 0.24 &&
            c.w < region.width * 0.95 &&
            c.w / c.h > 0.63 &&
            c.w / c.h < 1.45 &&
            c.area / (c.w * c.h) > 0.55 &&
            c.x0 > 20 &&
            c.x1 < pixels.width - 21 &&
            c.y0 > 20 &&
            c.y1 < pixels.height - 21,
        );
        if (dot) reads.push({ value: ".", confidence: 100 });
        continue;
      }
      const data = await recognize(pixels, "0123456789", "7");
      const text = data.text.replace(/\s/g, "");
      const value = (field === "integer" ? /^(?:\d{2}|100)$/ : /^\d{3}$/).test(
        text,
      )
        ? text
        : "";
      reads.push({
        value,
        confidence: data.confidence,
        text,
        green: input === green,
      });
      if (
        value &&
        reads.some(
          (read) => read.value === value && read.confidence >= 78 && read.green,
        ) &&
        reads.some(
          (read) =>
            read.value === value && read.confidence >= 78 && !read.green,
        )
      )
        break;
    }
    if (field === "fraction" && (check.remainingMs?.() ?? Infinity) >= 1200) {
      const leading = bestReading(reads, 56);
      const rival = reads.some(
        (read) => read.value && read.value !== leading && read.confidence >= 60,
      );
      if (!leading || rival) {
        const isolated = colorRegion(image, [0.469, 0.449, 0.365, 0.323], 0);
        const softGreen = smoothChannel(
          isolated,
          1,
          [5, 12, 20, 24, 20, 12, 5],
        );
        // In a reflection the rightmost digit can merge with the bright label
        // above it. Also check the shorter crop when the full glyphs disagree.
        const closeGreen = colorRegion(softGreen, [0, 0.074, 0.948, 0.926], 0);
        for (const [input, cutoff] of [
          [softGreen, 190],
          [softGreen, 184],
          [green, 190],
          [red, 125],
          [closeGreen, 190],
        ]) {
          const shorter = input === closeGreen;
          const pixels = cropRegion(input, entire, cutoff, 18);
          const digits = components(pixels)
            .filter(
              (c) =>
                c.h > region.height * 0.61 &&
                c.w > region.width * 0.076 &&
                c.w < region.width * 0.36 &&
                c.x0 >= 18,
            )
            .sort((a, b) => a.x0 - b.x0);
          if (digits.length !== 3) continue;
          const individual = [];
          for (const digit of digits) {
            const input = colorRegion(pixels, [
              digit.x0 / pixels.width,
              digit.y0 / pixels.height,
              digit.w / pixels.width,
              digit.h / pixels.height,
            ]);
            const decoded = await recognize(input, "0123456789", "10");
            individual.push({
              value: decoded.text.trim(),
              confidence: decoded.confidence,
            });
          }
          const candidate = individual.map((item) => item.value).join("");
          if (
            individual.every(
              (item) =>
                /^\d$/.test(item.value) &&
                item.confidence >= (shorter ? 70 : 50),
            ) &&
            reads.some(
              (read) =>
                read.value === candidate &&
                read.confidence >= (shorter ? 65 : 55) &&
                (!shorter || read.green),
            )
          ) {
            scoreParts.fractionVerified = candidate;
            break;
          }
        }
      }
    }
    scoreParts[field] = reads;
  }
  const integer = bestReading(scoreParts.integer, 56);
  const fraction =
    scoreParts.fractionVerified || bestReading(scoreParts.fraction, 56);
  if (!scoreParts.fractionVerified && fraction) {
    const green = scoreParts.fraction.filter(
      (read) => read.green && read.value && read.confidence >= 65,
    );
    // Several red thresholds can share the same glare. A conflicting green
    // reading must be settled by the isolated glyph pass or the legacy reader.
    if (green.length && green.every((read) => read.value !== fraction))
      return null;
  }
  if (integer && fraction && scoreParts.dot.length >= 2)
    result.score = upperScore(integer + "." + fraction);
  result.diagnostics.results.score = scoreParts;
  if (!result.score) return null;
  check({ ...result });
  progress(
    captureDate
      ? "曲名・アーティストを読み取り中"
      : "曲名・アーティスト・日付を読み取り中",
  );
  for (const field of textFields) {
    if ((check.remainingMs?.() ?? Infinity) < 750) break;
    const raw = colorRegion(image, boxes[field], 0);
    const closeArtist =
      field === "artist" && colorRegion(image, [0.059, 0.194, 0.33, 0.086], 0);
    const red = smoothChannel(raw, 0),
      green = smoothChannel(raw, 1);
    const contrasts = [localTextContrast(red, 0), localTextContrast(green, 0)];
    const reads = [];
    // Red carries most of the contrast. The ratio to blue also preserves
    // letters when the light-blue background fades across the photographed panel.
    const relative = colorRegion(raw, entire, 0);
    for (let i = 0; i < relative.data.length; i += 4)
      relative.data[i] =
        relative.data[i + 1] =
        relative.data[i + 2] =
          Math.min(255, (255 * raw.data[i]) / Math.max(1, raw.data[i + 2]));
    const balanced = smoothChannel(relative, 0);
    const variants =
      field === "date"
        ? [
            stretchChannel(raw, 0, 2, false),
            stretchChannel(raw, 0, 2),
            stretchChannel(raw, 0, 1.5, false),
            stretchChannel(raw, 1, 2),
            cropRegion(red, entire, 120),
            cropRegion(balanced, entire, 151),
          ]
        : [
            ...(closeArtist
              ? [
                  textRegion(closeArtist, entire, 120),
                  {
                    pixels: () =>
                      artistContrast(
                        colorRegion(image, [0.057, 0.195, 0.53, 0.079], 0),
                      ),
                  },
                  {
                    pixels: () =>
                      artistContrast(
                        colorRegion(image, [0.057, 0.199, 0.4, 0.074], 0),
                        97,
                      ),
                    checkRightEdge: true,
                  },
                ]
              : []),
            stretchChannel(raw, 0, 2, false),
            stretchChannel(raw, 1, 0.7, false),
            stretchChannel(raw, 1),
            stretchChannel(raw, 0),
            textRegion(contrasts[0], entire, 157),
            textRegion(contrasts[1], entire, 158),
            textRegion(balanced, entire, 175),
            ...(closeArtist
              ? [
                  stretchChannel(closeArtist, 0, 1.9, false),
                  stretchChannel(closeArtist, 1, 0.82, false),
                ]
              : []),
          ];
    for (const variant of variants) {
      if ((check.remainingMs?.() ?? Infinity) < 600) break;
      const pixels = variant?.pixels ? variant.pixels() : variant;
      if (!pixels) continue;
      const data = await recognize(
        pixels,
        field === "date" ? "0123456789/-." : "",
      );
      if (
        variant.checkRightEdge &&
        data.blocks?.some(
          ({ bbox }) => bbox.x1 >= pixels.width - 20 - (bbox.y1 - bbox.y0),
        )
      )
        continue;
      const value =
        field === "date"
          ? upperDate(data.text)
          : cleanUpperText(data)
              .normalize("NFKC")
              .replace(/\s+(?:[:;.,、。…ー—-]+\s*)+$/u, "")
              .trim();
      reads.push({ value, confidence: data.confidence, text: data.text });
      if (
        value &&
        data.confidence >= 70 &&
        reads.filter((read) => read.value === value && read.confidence >= 60)
          .length >= 2
      )
        break;
    }
    result[field] = bestReading(reads, field === "date" ? 30 : 58);
    result.diagnostics.results[field] = reads;
    check({ ...result });
  }
  const unresolved = (field) =>
    !result[field] ||
    result.diagnostics.results[field].filter(
      ({ value, confidence }) => value === result[field] && confidence >= 60,
    ).length < 2;
  if (
    textFields.some(unresolved) &&
    (check.remainingMs?.() ?? Infinity) >= 3800
  ) {
    const alternateCheck = () => check();
    alternateCheck.remainingMs = check.remainingMs;
    const alternate = await readUpperScreen(
      worker,
      image,
      encode,
      progress,
      alternateCheck,
      true,
      true,
      { knownHeartScore: result.score, captureDate },
    );
    if (alternate?.layout === result.layout) {
      for (const field of textFields) {
        const reads = result.diagnostics.results[field];
        const leader = result[field];
        const alternatives = alternate.diagnostics.results[field];
        let other = alternate[field];
        if (field === "date" && !other) other = bestReading(alternatives, 65);
        if (field === "title" && other && other.length === 1) {
          const full = bestReading(
            alternatives.filter(
              (item) => item.value.length === 2 && item.value.endsWith(other),
            ),
            65,
          );
          if (full) other = full;
        }
        const agrees =
          alternate.diagnostics.results[field].filter(
            (read) => read.value === other && read.confidence >= 68,
          ).length >= 2;
        if (
          other &&
          unresolved(field) &&
          (!leader ||
            (agrees && !leader.endsWith(other)) ||
            !reads.some(
              (read) => read.value === leader && read.confidence >= 78,
            ))
        )
          result[field] = other;
        reads.push(...alternatives);
      }
    }
  }
  return result;
}

export async function readWowTitle(worker, image, encode, check) {
  if (!image || (check.remainingMs?.() ?? Infinity) < 3500) return "";
  const raw = colorRegion(image, [0.057, 0.064, 0.48, 0.105], 0);
  const variants = [120, 140].map((cutoff) => textRegion(raw, entire, cutoff));
  if (
    variants.some(
      (pixels) => !pixels || pixels.bounds[0] + pixels.bounds[2] > 0.93,
    )
  )
    return "";
  check();
  await worker.setParameters({
    tessedit_pageseg_mode: "13",
    tessedit_char_whitelist: "",
    user_defined_dpi: "150",
    tessedit_enable_doc_dict: "0",
    classify_enable_learning: "0",
  });
  const reads = [];
  for (const pixels of variants) {
    if ((check.remainingMs?.() ?? Infinity) < 3000) return "";
    const { data } = await worker.recognize(
      await encode(pixels),
      {},
      { text: true, blocks: true },
    );
    check();
    const value = cleanUpperText(data).normalize("NFKC").trim();
    if (!value || data.confidence < 58) return "";
    reads.push({ value, confidence: data.confidence });
  }
  return reads[0].value === reads[1].value &&
    reads.some(({ confidence }) => confidence >= 80)
    ? reads[0].value
    : "";
}

export function rectifyWowPanel(image, corners) {
  return rectify(
    image,
    corners.map(([x, y]) => [x * image.width, y * image.height]),
    1440,
    810,
  );
}

// Convert the preview quadrilateral to a small native-resolution crop. The
// corners travel with it, so the OCR path does not have to detect them twice.
export function wowPanelSource(preview, sourceWidth, sourceHeight) {
  // Work at one geometry scale even when the camera preview is larger.
  const factor = Math.min(1, 1600 / Math.max(preview.width, preview.height));
  const width = Math.round(preview.width * factor),
    height = Math.round(preview.height * factor);
  const view =
    factor === 1
      ? preview
      : rectify(
          preview,
          [
            [0, 0],
            [preview.width - 1, 0],
            [preview.width - 1, preview.height - 1],
            [0, preview.height - 1],
          ],
          width,
          height,
        );
  const corners = findWowPanel(view);
  if (!corners || !hasCyanPanel(view, corners)) return null;
  const scaled = corners.map(([x, y]) => [
    (x * sourceWidth) / width,
    (y * sourceHeight) / height,
  ]);
  const xs = scaled.map(([x]) => x),
    ys = scaled.map(([, y]) => y);
  const left = Math.floor(Math.min(...xs)),
    top = Math.floor(Math.min(...ys));
  const cropWidth =
      Math.min(sourceWidth, Math.ceil(Math.max(...xs)) + 1) - left,
    cropHeight = Math.min(sourceHeight, Math.ceil(Math.max(...ys)) + 1) - top;
  return {
    left,
    top,
    width: cropWidth,
    height: cropHeight,
    corners: scaled.map(([x, y]) => [
      (x - left) / cropWidth,
      (y - top) / cropHeight,
    ]),
  };
}
