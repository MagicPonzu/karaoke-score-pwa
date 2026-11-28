import { scorePanel } from "./panel-geometry.js";
import { textRegion } from "./region-text.js";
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
    gold = /感性/.test(compact);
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
export async function readUpperScreen(
  worker,
  image,
  encode,
  progress = () => {},
  check = () => {},
  bonusDetected = false,
  aligned = false,
) {
  const anchors = [80, 120, 160, 200]
    .map((c) => findLargeScore(image, c))
    .filter(Boolean)
    .sort((a, b) => b.rank - a.rank);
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
  let family = "",
    modeReads = [];
  for (const input of [
    bonus,
    ...[35, 45, 60, 80, 120, 160, 200].map((c) =>
      cropRegion(bonus, [0, 0, 1, 1], c, 20, 0),
    ),
  ]) {
    const data = await recognize(input, "11");
    modeReads.push(data.text);
    family = bonusFamily(data.text);
    if (family) break;
  }
  if (!family && !bonusDetected) return null;
  if (family && family !== anchor.type) return null; // Color and label disagreement must not pick a template.
  family ||= anchor.type;
  const results = { score: [], title: [], artist: [], date: [] };
  progress("画面に合わせて総合点を読み取り中");
  const score = anchorCrop(image, anchor, [
    -0.12,
    -0.12,
    family === "gold" ? 4.15 : 3.5,
    1.32,
  ]);
  for (const cutoff of [35, 45, 60, 80, 120, 160, 200]) {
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
        text: data.text,
      });
    }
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
  for (const field of ["title", "artist", "date"]) {
    progress(
      field === "title"
        ? "画面に合わせて曲名を読み取り中"
        : field === "artist"
          ? "画面に合わせてアーティストを読み取り中"
          : "画面に合わせて日付を読み取り中",
    );
    const raw = anchorCrop(image, anchor, boxes[field]);
    for (const [channel, cutoff] of [
      [0, 25],
      [0, 35],
      [0, 45],
      [0, 60],
      [0, 80],
      [0, 100],
      [0, 120],
      [0, 160],
      [0, 200],
      [1, 60],
      [1, 100],
      [1, 130],
      [1, 160],
    ]) {
      const pixels = textRegion(raw, [0, 0, 1, 1], cutoff, channel);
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
    }
  }
  if (family === "heart") {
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
  if (!aligned) {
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
  const values = Object.fromEntries(
    Object.entries(results).map(([k, v]) => [
      k,
      choose(
        v,
        k === "score" || k === "title" ? 30 : 40,
        k === "score" ? 30 : 75,
      ),
    ]),
  );
  // New templates remain review-only while tested on a small set of supplied examples.
  // Unreadable dates are never completed from the current date, neighboring photos, or a song dictionary.
  return {
    ...values,
    unknown: true,
    supported: true,
    reviewLayout: true,
    layout: family === "gold" ? "gold-bonus" : "heart-bonus",
    parserVersion: "photo-0.7",
    evidence: { score: false, title: false, artist: false, date: false },
    diagnostics: { anchor, modeReads, results, panel },
  };
}
