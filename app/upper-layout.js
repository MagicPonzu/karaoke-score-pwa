import { scorePanel } from "./panel-geometry.js";
import { localTextContrast, textRegion } from "./region-text.js";
import { validDate } from "./domain.js";
import {
  cropRegion,
  colorRegion,
  components,
  rectify,
  normalizeScore,
} from "./vision.js";

export function findLargeScore(image, cutoff = 150) {
  const binary = cropRegion(image, [0, 0, 1, 1], cutoff, 0, 0),
    cs = components(binary);
  const glyphs = cs.filter(
    (c) =>
      c.h > image.height * 0.075 &&
      c.h < image.height * 0.58 &&
      c.w / c.h > 0.2 &&
      c.w / c.h < 1.35 &&
      c.x1 < image.width * 0.75 &&
      c.area / (c.w * c.h) > 0.16,
  );
  let best = null;
  for (const a of glyphs)
    for (const b of glyphs) {
      if (
        a.y0 < a.h * 0.55 ||
        b.y0 < b.h * 0.55 ||
        b.x0 <= a.x1 ||
        b.x0 - a.x1 > a.h * 0.6 ||
        Math.min(a.h, b.h) / Math.max(a.h, b.h) < 0.72 ||
        Math.abs(a.y1 - b.y1) > Math.max(a.h, b.h) * 0.3
      )
        continue;
      const rank = Math.min(a.h, b.h) * Math.sqrt(a.area + b.area);
      if (!best || rank > best.rank) best = { a, b, rank };
    }
  if (!best) return null;
  const { a, b } = best,
    h = (a.h + b.h) / 2,
    slope = (b.y1 - a.y1) / ((b.x0 + b.x1 - a.x0 - a.x1) / 2);
  const colors = [];
  for (const c of [a, b])
    for (let y = c.y0; y <= c.y1; y += 2)
      for (let x = c.x0; x <= c.x1; x += 2) {
        const i = (y * image.width + x) * 4;
        if (image.data[i] > cutoff)
          colors.push(image.data[i] - image.data[i + 2]);
      }
  // Warm bands survive the blue cast and horizontal scan lines of photographed gold digits.
  // Neutral or blue digits must still agree with the recognized layout label.
  colors.sort((a, b) => a - b);
  return {
    left: a.x0,
    top: a.y0,
    height: h,
    baseline: (a.y1 + b.y1) / 2,
    slope,
    type: colors[Math.floor(colors.length * 0.9)] > 30 ? "gold" : "heart",
    rank: best.rank,
  };
}
export function anchorCrop(image, anchor, [x, y, w, h], scale = 240) {
  const size = anchor.height,
    left = anchor.left + x * size,
    top = anchor.top + y * size,
    right = left + w * size,
    bottom = top + h * size;
  const dy = (xx) => anchor.slope * (xx - anchor.left),
    corners = [
      [left, top + dy(left)],
      [right, top + dy(right)],
      [right, bottom + dy(right)],
      [left, bottom + dy(left)],
    ];
  return rectify(
    image,
    corners,
    Math.max(1, Math.round(w * scale)),
    Math.max(1, Math.round(h * scale)),
  );
}

// These are visual layout families, not manufacturer mode names.
export function bonusFamily(text) {
  const compact = text.replace(/\s/g, "");
  const heart = /ハート/.test(compact),
    gold = /感性|A[i1l].{0,8}ボーナス/iu.test(compact);
  return heart === gold ? "" : heart ? "heart" : "gold";
}
export function upperScore(text, decimalIndex) {
  const compact = text.replace(/\s/g, "");
  let value = "";
  if (
    decimalIndex &&
    /^\d{5,6}$/.test(compact) &&
    compact.length === decimalIndex + 3
  )
    value = compact.slice(0, decimalIndex) + "." + compact.slice(decimalIndex);
  else value = compact.match(/^(\d{2,3}\.\d{3})\.?$/)?.[1] || "";
  return value && Number(value) <= 100 ? value : "";
}
// Check only the large score on an alternate perspective, using two distinct
// normalized digit images whose decimal position was found in the pixels.
export async function readAlternateUpperScore(
  worker,
  frame,
  family,
  encode,
  check,
) {
  const seenAnchors = new Set();
  const seenPixels = new Set();
  let candidate = "",
    attempts = 0;
  for (const level of [80, 120, 160, 200]) {
    if ((check.remainingMs?.() ?? Infinity) < 700) break;
    const anchor = findLargeScore(frame, level);
    if (!anchor || anchor.type !== family) continue;
    const key = [anchor.left, anchor.top, anchor.height, anchor.slope].join(
      "/",
    );
    if (seenAnchors.has(key)) continue;
    seenAnchors.add(key);
    const crop = anchorCrop(frame, anchor, [
      -0.12,
      -0.12,
      family === "gold" ? 4.15 : 3.5,
      1.32,
    ]);
    for (const cutoff of [120, 80, 160]) {
      if ((check.remainingMs?.() ?? Infinity) < 700 || attempts >= 4) return "";
      const normalized = normalizeScore(
        cropRegion(crop, [0, 0, 1, 1], cutoff, 20, 0),
      );
      if (!normalized || !Number.isInteger(normalized.decimalIndex)) continue;
      // Identical results of binarization give the OCR engine the same evidence.
      let hash = 2166136261;
      for (let i = 0; i < normalized.data.length; i += 4)
        hash = Math.imul(hash ^ normalized.data[i], 16777619);
      const pixelKey = [
        normalized.width,
        normalized.height,
        normalized.decimalIndex,
        hash,
      ].join("/");
      if (seenPixels.has(pixelKey)) continue;
      seenPixels.add(pixelKey);
      if (attempts++ === 0)
        await worker.setParameters({
          tessedit_pageseg_mode: "13",
          tessedit_char_whitelist: "0123456789.",
          user_defined_dpi: "150",
          tessedit_enable_doc_dict: "0",
          classify_enable_learning: "0",
        });
      const { data } = await worker.recognize(await encode(normalized));
      check();
      const digits = data.text.replace(/\s/g, "");
      if (!/^\d{5,6}$/.test(digits) || data.confidence < 75) continue;
      const value = upperScore(digits, normalized.decimalIndex);
      if (!value) continue;
      if (candidate) return candidate === value ? value : "";
      candidate = value;
    }
  }
  return "";
}
export function upperDate(text) {
  const m = text.match(
    /(?<!\d)(20\d{2})\s*[/年.-]\s*(\d{2})\s*[/月.-]\s*(\d{2})(?!\d)/,
  );
  if (!m) return "";
  const value = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  return validDate(value) ? value : "";
}
const letters = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー";
function cleanText(text) {
  return text
    .trim()
    .replace(new RegExp(`(?<=[${letters}])\\s+(?=[${letters}])`, "gu"), "");
}
export function cleanUpperText(data) {
  const text = cleanText(data.text);
  // Rule fragments and punctuation from the frame are not names.
  if (
    !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}A-Za-z0-9]/u.test(
      text,
    ) ||
    /^[|_»\\\"^]/.test(text) ||
    /[|_=]/.test(text)
  )
    return "";
  const lines = (data.blocks || []).flatMap((b) =>
    (b.paragraphs || []).flatMap((p) => p.lines || []),
  );
  if (lines.length !== 1) return text;
  const words = lines[0].words || [];
  let out = "";
  let previous = null;
  for (const word of words) {
    const value = word.text?.trim();
    if (!value) continue;
    const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/u,
      gap = previous ? word.bbox.x0 - previous.bbox.x1 : 0,
      h = Math.max(
        word.bbox.y1 - word.bbox.y0,
        lines[0].rowAttributes?.rowHeight || 0,
      );
    const join =
      previous &&
      ((cjk.test(out.at(-1)) && cjk.test(value[0])) ||
        (cjk.test(out.at(-1)) && /^[A-Za-z0-9]/.test(value) && gap < h * 0.35));
    out += (out && !join ? " " : "") + value;
    previous = word;
  }
  return out || text;
}
function choose(items, min = 40, single = 75) {
  const groups = new Map();
  for (const item of items.filter((i) => i.value && i.confidence >= 25)) {
    const group = groups.get(item.value) || [];
    group.push(item);
    groups.set(item.value, group);
  }
  const ranked = [...groups]
    .map(([value, list]) => ({
      value,
      count: list.length,
      confidence: list.reduce((n, i) => n + i.confidence, 0) / list.length,
      weight: list.reduce((n, i) => n + (i.weight || 1), 0),
    }))
    .filter(
      (i) => i.confidence >= min && (i.count >= 2 || i.confidence >= single),
    )
    .sort((a, b) => b.weight - a.weight || b.confidence - a.confidence);
  return ranked[0]?.value || "";
}
export function chooseUpperScore(items) {
  const usual = choose(items, 30, 30);
  if (usual) return usual;
  // Tesseract sometimes reports confidence 0 for a digit-only normalized line.
  // Keep a review-only candidate only when the physical decimal and digit count
  // were verified and at least three thresholds agree without a rival reading.
  const verified = items.filter((item) => item.decimalVerified && item.value);
  if (
    verified.length < 3 ||
    new Set(verified.map((item) => item.value)).size !== 1 ||
    new Set(verified.map((item) => item.cutoff)).size < 3
  )
    return "";
  return verified[0].value;
}
export function upperTextCorroborated(items) {
  const chosen = choose(items, 75, 90);
  if (
    !chosen ||
    items.some(
      (item) => item.value && item.value !== chosen && item.confidence >= 75,
    )
  )
    return false;
  const matches = items.filter(
    (item) => item.value === chosen && item.confidence >= 75,
  );
  return (
    new Set(matches.map((item) => item.source.split("/")[0])).size >= 2 &&
    new Set(matches.map((item) => item.source.split("/").slice(0, 2).join("/")))
      .size >= 3
  );
}
export async function readUpperScreen(
  worker,
  image,
  encode,
  progress = () => {},
  check = () => {},
  bonusDetected = false,
  aligned = false,
  { knownHeartScore = "", captureDate = "" } = {},
) {
  const anchors = [80, 120, 160, 200]
    .map((c) => findLargeScore(image, c))
    .filter(Boolean)
    .sort((a, b) => b.rank - a.rank);
  const support = (a) =>
    anchors.filter(
      (b) =>
        Math.abs(a.left - b.left) < a.height * 0.2 &&
        Math.abs(a.top - b.top) < a.height * 0.2 &&
        Math.min(a.height, b.height) / Math.max(a.height, b.height) > 0.8,
    ).length;
  const structure = new Map(
    anchors.map((a) => {
      const crop = anchorCrop(image, a, [-0.12, -0.12, 4.15, 1.32]);
      return [
        a,
        [60, 100, 160].filter((c) =>
          normalizeScore(cropRegion(crop, [0, 0, 1, 1], c, 20, 0)),
        ).length,
      ];
    }),
  );
  anchors.sort(
    (a, b) =>
      Number(structure.get(b) > 0) - Number(structure.get(a) > 0) ||
      support(b) - support(a) ||
      b.rank - a.rank,
  );
  const anchor = anchors[0];
  if (!anchor) return null;
  if (aligned) anchor.slope = 0;
  const recognize = async (pixels, mode = "7", whitelist = "") => {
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
  progress("採点画面の種類を確認中");
  const bonus = anchorCrop(image, anchor, [1.4, -0.45, 2.9, 0.9]);
  let family = knownHeartScore ? "heart" : "",
    modeReads = [];
  for (const input of family
    ? []
    : [
        bonus,
        ...[60, 100, 130].map((c) => cropRegion(bonus, [0, 0, 1, 1], c, 20, 1)),
        ...[35, 45, 60, 80, 120, 160, 200].map((c) =>
          cropRegion(bonus, [0, 0, 1, 1], c, 20, 0),
        ),
      ]) {
    const data = await recognize(input, "11");
    modeReads.push(data.text);
    family = bonusFamily(data.text);
    if (family) break;
  }
  const inferred = !family && !bonusDetected;
  // A warm large-score font plus two metadata rows above it is also a layout signal.
  // This path remains review-only and must be corroborated after reading the fields.
  if (inferred && anchor.type !== "gold") return null;
  if (family && family !== anchor.type && !knownHeartScore) return null; // Color and label disagreement must not pick a template.
  if (inferred) {
    // Reject decorative warm shapes before the expensive full template passes.
    // Metadata must appear in both rows above the large digits.
    for (const box of [
      [-0.05, -0.9, 4, 0.4],
      [-0.05, -0.5, 4, 0.3],
    ]) {
      const raw = anchorCrop(image, anchor, box);
      let textFound = false;
      for (const [channel, cutoff] of [
        [1, 60],
        [0, 80],
      ]) {
        if ((check.remainingMs?.() ?? Infinity) < 1000) break;
        const pixels = textRegion(raw, [0, 0, 1, 1], cutoff, channel);
        if (!pixels) continue;
        const data = await recognize(pixels, "7"),
          value = cleanUpperText(data);
        if (
          data.confidence >= 50 &&
          value.length <= 80 &&
          !/^(ゲスト|前回|最高|全国平均|分析レポート)$/.test(value)
        ) {
          textFound = true;
          break;
        }
      }
      if (!textFound) return null;
    }
  }
  family ||= anchor.type;
  const results = { score: [], title: [], artist: [], date: [] };
  progress("画面に合わせて総合点を読み取り中");
  const score = anchorCrop(image, anchor, [
    -0.12,
    -0.12,
    family === "gold" ? 4.15 : 3.5,
    1.32,
  ]);
  for (const cutoff of knownHeartScore ? [] : [35, 45, 60, 80, 120, 160, 200]) {
    const binary = cropRegion(score, [0, 0, 1, 1], cutoff, 20, 0),
      normalized = normalizeScore(binary);
    for (const [kind, pixels] of [
      ["binary", binary],
      ["normalized", normalized],
    ]) {
      if (!pixels) continue;
      const data = await recognize(pixels, "13", "0123456789.");
      results.score.push({
        value: upperScore(data.text, pixels.decimalIndex),
        confidence: data.confidence,
        source: kind,
        cutoff,
        decimalVerified:
          kind === "normalized" && Number.isInteger(pixels.decimalIndex),
        text: data.text,
      });
    }
  }
  if (!inferred) {
    const partialScore = knownHeartScore || chooseUpperScore(results.score);
    if (partialScore)
      check({
        title: "",
        artist: "",
        date: captureDate,
        score: partialScore,
        unknown: true,
        supported: true,
        layout: family === "gold" ? "gold-bonus" : "heart-bonus",
        parserVersion: "photo-0.8",
      });
  }
  const boxes =
    family === "gold"
      ? {
          title: [-0.05, -0.9, 4, 0.4],
          artist: [-0.05, -0.5, 4, 0.3],
          date: [2.8, 1.05, 1.6, 0.5],
        }
      : {
          title: [-0.2, -0.68, 3.8, 0.33],
          artist: [-0.2, -0.36, 3.8, 0.23],
          date: [1.35, 1.1, 0.95, 0.32],
        };
  const fields = captureDate
      ? ["title", "artist"]
      : ["title", "artist", "date"],
    rawFields = Object.fromEntries(
      fields.map((field) => [field, anchorCrop(image, anchor, boxes[field])]),
    ),
    resolved = new Set();
  // Visit every field before refining any one of them, so a deadline leaves a
  // useful whole result. Only independent color channels can end refinement.
  for (const [channel, cutoff] of [
    [1, 100],
    [0, 80],
    [1, 60],
    [0, 160],
    [0, 45],
    [1, 130],
    [0, 25],
    [0, 35],
    [0, 60],
    [0, 100],
    [0, 120],
    [0, 200],
    [1, 160],
  ]) {
    for (const field of fields) {
      if (resolved.has(field)) continue;
      progress(
        field === "title"
          ? "画面に合わせて曲名を読み取り中"
          : field === "artist"
            ? "画面に合わせてアーティストを読み取り中"
            : "画面に合わせて日付を読み取り中",
      );
      const pixels = textRegion(
        rawFields[field],
        [0, 0, 1, 1],
        cutoff,
        channel,
      );
      if (!pixels) continue;
      for (const mode of field === "date" ? ["7"] : ["7", "13"]) {
        const data = await recognize(
          pixels,
          mode,
          field === "date" ? "0123456789/.-" : "",
        );
        results[field].push({
          value: field === "date" ? upperDate(data.text) : cleanUpperText(data),
          confidence: data.confidence,
          source: `${channel}/${cutoff}/${mode}`,
          text: data.text,
        });
      }
      if (upperTextCorroborated(results[field])) resolved.add(field);
      const partial = Object.fromEntries(
        Object.entries(results).map(([k, items]) => [
          k,
          k === "score"
            ? knownHeartScore || chooseUpperScore(items)
            : choose(items, k === "title" ? 30 : 40, 75),
        ]),
      );
      if (!inferred || (partial.score && partial.title && partial.artist))
        check({
          ...partial,
          date: captureDate || partial.date,
          diagnostics: { results },
          unknown: true,
          supported: true,
          layout: family === "gold" ? "gold-bonus" : "heart-bonus",
          parserVersion: "photo-0.8",
        });
    }
  }
  if (family === "heart" && !captureDate) {
    // Exclude the neighboring average, ranking and profile box from the date line.
    const narrow = anchorCrop(image, anchor, [1.4, 1.14, 0.83, 0.22], 320);
    for (const pixels of [
      colorRegion(narrow, [0, 0, 1, 1]),
      ...[60, 80, 160, 200].map((c) => textRegion(narrow, [0, 0, 1, 1], c, 0)),
    ]) {
      if (!pixels) continue;
      const data = await recognize(pixels, "7", "0123456789/.-");
      results.date.push({
        value: upperDate(data.text),
        confidence: data.confidence,
        source: "narrow",
        text: data.text,
      });
    }
    const wide = anchorCrop(image, anchor, [1.2, 1.05, 1.2, 0.65]);
    for (const cutoff of [60, 80, 160, 200]) {
      const data = await recognize(
        cropRegion(wide, [0, 0, 1, 1], cutoff, 20, 0),
        "11",
      );
      results.date.push({
        value: upperDate(data.text),
        confidence: data.confidence,
        source: `wide/${cutoff}`,
        text: data.text,
      });
    }
  }
  let panel = null,
    alignedResult = null;
  if (!aligned && (check.remainingMs?.() ?? Infinity) > 3500) {
    panel = scorePanel(image, anchor);
    if (panel) {
      progress("採点欄の傾きを補正して読み直し中");
      const corrected = rectify(
        image,
        panel.corners,
        1600,
        family === "gold" ? 1000 : 900,
      );
      alignedResult = await readUpperScreen(
        worker,
        corrected,
        encode,
        progress,
        check,
        true,
        true,
        { captureDate },
      );
      if (
        alignedResult?.layout ===
        (family === "gold" ? "gold-bonus" : "heart-bonus")
      )
        for (const field of ["score", "title", "artist", "date"])
          results[field].push(
            ...alignedResult.diagnostics.results[field].map((item) => ({
              ...item,
              source: "panel/" + item.source,
              weight:
                1 +
                0.5 *
                  Math.max(
                    0,
                    Math.min(
                      1,
                      (Math.min(
                        panel.topLine.coverage,
                        panel.bottom.coverage,
                        panel.l.coverage,
                        panel.r.coverage,
                      ) -
                        0.6) /
                        0.4,
                    ),
                  ),
            })),
          );
    }
  }
  const selectedValues = () =>
    Object.fromEntries(
      Object.entries(results).map(([k, v]) => [
        k,
        k === "score"
          ? knownHeartScore || chooseUpperScore(v)
          : choose(v, k === "title" ? 30 : 40, 75),
      ]),
    );
  if (
    family === "heart" &&
    !aligned &&
    (check.remainingMs?.() ?? Infinity) > 1400 &&
    !upperTextCorroborated(results.artist)
  ) {
    // Preserve the result of the usual passes if this optional read hits the deadline.
    check({
      ...selectedValues(),
      layout: "heart-bonus",
      parserVersion: "photo-0.8",
      unknown: true,
      supported: true,
      diagnostics: { results },
    });
    const contrastReads = [];
    for (const [channel, cutoffs] of [
      [0, [166]],
      [1, [166, 188]],
    ]) {
      if ((check.remainingMs?.() ?? Infinity) < 850) break;
      const contrast = localTextContrast(rawFields.artist, channel);
      for (const cutoff of cutoffs) {
        if ((check.remainingMs?.() ?? Infinity) < 850) break;
        const pixels = textRegion(contrast, [0, 0, 1, 1], cutoff);
        if (!pixels) continue;
        const data = await recognize(pixels);
        contrastReads.push({
          value: cleanUpperText(data),
          confidence: data.confidence,
          source: `contrast/${channel}/${cutoff}`,
          text: data.text,
        });
      }
    }
    const corroborated = contrastReads.filter(
      (item) =>
        item.value &&
        item.confidence >= 50 &&
        (contrastReads.some(
          (other) =>
            other.value === item.value &&
            other.confidence >= 50 &&
            other.source.split("/")[1] !== item.source.split("/")[1],
        ) ||
          results.artist.some(
            (other) => other.value === item.value && other.confidence >= 50,
          )),
    );
    results.artist.push(...corroborated);
  }
  const values = selectedValues();
  if (inferred) {
    const uiLabel = /^(ゲスト|前回|前々回|最高|全国平均|分析レポート)$/u;
    if (
      !values.title ||
      !values.artist ||
      !values.score ||
      uiLabel.test(values.title) ||
      uiLabel.test(values.artist) ||
      results.score.filter(
        (i) => i.value === values.score && i.confidence >= 60,
      ).length < 2
    )
      return null;
  }
  // New templates remain review-only while tested on a small set of supplied examples.
  // Unreadable dates are never completed from the current date, neighboring photos, or a song dictionary.
  return {
    ...values,
    date: captureDate || values.date,
    unknown: true,
    supported: true,
    reviewLayout: true,
    inferredLayout: inferred,
    layout: family === "gold" ? "gold-bonus" : "heart-bonus",
    parserVersion: "photo-0.8",
    evidence: { score: false, title: false, artist: false, date: false },
    diagnostics: { anchor, modeReads, results, panel },
  };
}
