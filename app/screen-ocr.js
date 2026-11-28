import { readUpperScreen } from "./upper-layout.js";
import {
  cropRegion,
  normalizeScore,
  colorRegion,
  detectScreen,
  rectify,
} from "./vision.js";
import { textRegion } from "./region-text.js";
import { validDate } from "./domain.js";
const linesOf = (data) =>
  (data.blocks || []).flatMap((b) =>
    (b.paragraphs || []).flatMap((p) => p.lines || []),
  );
const letters = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー";
export const cleanJapanese = (text) =>
  text
    .trim()
    .replace(new RegExp(`(?<=[${letters}])\\s+(?=[${letters}])`, "gu"), "");
function parsedDate(text) {
  const m = text
    .trim()
    .match(/^(20\d{2})\s*[/年.-]\s*(\d{1,2})\s*[/月.-]\s*(\d{1,2})\s*日?$/);
  if (!m) return "";
  const v = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  return validDate(v) ? v : "";
}
export function consensus(items, numeric = false) {
  const groups = new Map();
  for (const item of items.filter((i) => i.value)) {
    const group = groups.get(item.value) || [];
    group.push(item);
    groups.set(item.value, group);
  }
  const ranked = [...groups]
    .map(([value, items]) => ({
      value,
      count: items.length,
      sources: new Set(
        items.filter((i) => i.confidence >= 40).map((i) => i.source),
      ).size,
      confidence: items.reduce((s, i) => s + i.confidence, 0) / items.length,
    }))
    .sort(
      (a, b) =>
        b.sources - a.sources ||
        b.count - a.count ||
        b.confidence - a.confidence,
    );
  const winner = ranked[0],
    runner = ranked[1];
  return {
    value: winner?.value || "",
    stable:
      !!winner &&
      winner.count >= 2 &&
      (numeric || winner.confidence >= 45) &&
      (numeric ? true : winner.sources >= 2) &&
      (!runner ||
        winner.sources > runner.sources ||
        (winner.sources === runner.sources &&
          winner.count >= runner.count + 2)),
  };
}
export async function readScreen(
  worker,
  image,
  encode,
  progress = () => {},
  check = () => {},
) {
  await worker.setParameters({
    tessedit_pageseg_mode: "11",
    tessedit_char_whitelist: "",
    user_defined_dpi: "150",
    tessedit_enable_doc_dict: "0",
    classify_enable_learning: "0",
  });
  const { data: scan } = await worker.recognize(
    await encode(image),
    {},
    { text: true, blocks: true },
  );
  check();
  const supported =
    /全国\s*平均/.test(scan.text) || /分析\s*レポート/.test(scan.text);
  if (/感性|A[i1].*ボーナス/iu.test(scan.text))
    return {
      title: "",
      artist: "",
      date: "",
      score: "",
      unknown: true,
      unsupportedLayout: true,
      parserVersion: "photo-0.7",
    };
  const lines = (scan.blocks || []).flatMap((b) =>
    (b.paragraphs || []).flatMap((p) => p.lines || []),
  );
  const results = { date: [], title: [], artist: [], score: [] };
  for (const cutoff of [70, 100, 130]) {
    const pixels = normalizeScore(
      cropRegion(image, [0.045, 0.09, 0.4, 0.32], cutoff, 20, 1),
    );
    if (!pixels) continue;
    await worker.setParameters({
      tessedit_pageseg_mode: "7",
      tessedit_char_whitelist: "0123456789.",
      user_defined_dpi: "150",
      tessedit_enable_doc_dict: "0",
      classify_enable_learning: "0",
    });
    const { data } = await worker.recognize(await encode(pixels));
    check();
    const text = data.text.trim(),
      digits = text.replace(".", "");
    if (
      /^\d{2,3}\.?\d{3}$/.test(text) &&
      digits.length === pixels.decimalIndex + 3
    ) {
      const value =
        digits.slice(0, pixels.decimalIndex) +
        "." +
        digits.slice(pixels.decimalIndex);
      if (Number(value) <= 100)
        results.score.push({
          value,
          confidence: data.confidence,
          source: "green",
        });
    }
  }
  for (const [field, region] of [
    ["date", [0.33, 0.43, 0.2, 0.14]],
    ["title", [0.06, 0.56, 0.44, 0.075]],
    ["artist", [0.06, 0.635, 0.44, 0.065]],
  ]) {
    progress(
      field === "date"
        ? "日付を読み取り中"
        : field === "title"
          ? "曲名を読み取り中"
          : "アーティストを読み取り中",
    );
    const band = lines
      .filter((l) => {
        const b = l.bbox,
          cx = (b.x0 + b.x1) / 2 / image.width,
          cy = (b.y0 + b.y1) / 2 / image.height,
          h = (b.y1 - b.y0) / image.height;
        return (
          h > 0.018 &&
          h < 0.08 &&
          cx >= region[0] &&
          cx <= region[0] + region[2] &&
          cy >= region[1] &&
          cy <= region[1] + region[3]
        );
      })
      .sort((a, b) => b.confidence - a.confidence)[0];
    const push = (data, source) => {
      const value =
        field === "date" ? parsedDate(data.text) : cleanJapanese(data.text);
      results[field].push({ value, confidence: data.confidence, source });
    };
    if (band) push(band, "full");
    const box = band?.bbox;
    const rawRegion = box
      ? [
          (box.x0 - 5) / image.width,
          (box.y0 - 5) / image.height,
          (box.x1 - box.x0 + 10) / image.width,
          (box.y1 - box.y0 + 10) / image.height,
        ]
      : region;
    const inputs = [
      [
        "raw",
        colorRegion(
          image,
          textRegion(image, region, 100, 1)?.bounds || rawRegion,
        ),
      ],
      ...[70, 100, 130].map((c) => ["green", textRegion(image, region, c, 1)]),
      ...[35, 45].map((c) => ["red", textRegion(image, region, c, 0)]),
    ];
    for (const [source, pixels] of inputs) {
      if (!pixels) continue;
      await worker.setParameters({
        tessedit_pageseg_mode: "7",
        tessedit_char_whitelist: field === "date" ? "0123456789/.-" : "",
        user_defined_dpi: "150",
        tessedit_enable_doc_dict: "0",
        classify_enable_learning: "0",
      });
      for (const mode of field === "date" ? ["7"] : ["7", "13"]) {
        await worker.setParameters({ tessedit_pageseg_mode: mode });
        const { data } = await worker.recognize(
          await encode(pixels),
          {},
          { text: true, blocks: true },
        );
        check();
        push(data, source);
      }
    }
  }
  const selected = Object.fromEntries(
    Object.entries(results).map(([k, v]) => {
      const chosen = consensus(
        k === "date" ? v.filter((i) => i.confidence >= 75) : v,
        k === "score" || k === "date",
      );
      if (!chosen.stable && ["title", "artist"].includes(k)) {
        const full = v.find(
          (i) =>
            i.source === "full" && i.confidence >= 60 && !/[_|]/.test(i.value),
        );
        if (full?.value) chosen.value = full.value;
      }
      return [k, chosen];
    }),
  );
  const values = Object.fromEntries(
    Object.entries(selected).map(([k, v]) => [k, v.value]),
  );
  const competing = Object.entries(results).some(
    ([field, items]) =>
      field !== "date" &&
      field !== "score" &&
      items.some(
        (i) =>
          i.value &&
          i.value !== values[field] &&
          i.confidence >= 65 &&
          Math.abs(i.value.length - values[field].length) <= 1 &&
          new Set(
            items
              .filter((j) => j.value === i.value && j.confidence >= 50)
              .map((j) => j.source),
          ).size >= 2,
      ),
  );
  const ambiguous =
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]\s+[!！?？。、]/u.test(
      values.title,
    );
  return {
    ...values,
    evidence: Object.fromEntries(
      Object.entries(selected).map(([k, v]) => [
        k,
        v.stable && !(k === "title" && (competing || ambiguous)),
      ]),
    ),
    supported,
    unknown:
      !supported ||
      competing ||
      ambiguous ||
      Object.values(selected).some((v) => !v.stable),
    parserVersion: "screen-0.4",
    diagnostics: results,
  };
}

export async function readLegacyScreen(
  worker,
  image,
  encode,
  progress = () => {},
  check = () => {},
) {
  await worker.setParameters({
    tessedit_pageseg_mode: "11",
    tessedit_char_whitelist: "",
    user_defined_dpi: "150",
    tessedit_enable_doc_dict: "0",
    classify_enable_learning: "0",
  });
  check();
  const { data: scan } = await worker.recognize(
    await encode(image),
    {},
    { text: true, blocks: true },
  );
  check();
  if (/感性|A[i1].*ボーナス/iu.test(scan.text))
    return {
      title: "",
      artist: "",
      date: "",
      score: "",
      unknown: true,
      unsupportedLayout: true,
      parserVersion: "photo-0.7",
    };
  const lines = linesOf(scan),
    dateLines = lines.filter(
      (l) =>
        parsedDate(l.text) &&
        l.bbox.x0 > image.width * 0.3 &&
        l.bbox.x0 < image.width * 0.6 &&
        l.bbox.y0 > image.height * 0.4 &&
        l.bbox.y0 < image.height * 0.6,
    );
  if (dateLines.length !== 1)
    return {
      title: "",
      artist: "",
      date: "",
      score: "",
      unknown: true,
      parserVersion: "screen-0.3",
    };
  const anchor = dateLines[0].bbox.y0,
    date = parsedDate(dateLines[0].text),
    supported = /全国\s*平均/.test(scan.text);
  const band = (start, end) =>
    lines
      .filter(
        (l) =>
          l.bbox.y0 >= anchor + start &&
          l.bbox.y0 < anchor + end &&
          l.bbox.x0 < image.width * 0.5 &&
          l.bbox.y1 - l.bbox.y0 <= image.height * 0.08 &&
          (l.bbox.x0 + l.bbox.x1) / 2 >= image.width * 0.18 &&
          (l.bbox.x0 + l.bbox.x1) / 2 <= image.width * 0.42,
      )
      .sort((a, b) => b.confidence - a.confidence)[0];
  const fullTitle = band(40, 110),
    fullArtist = band(110, 190);
  const artist = fullArtist ? cleanJapanese(fullArtist.text) : "";
  const scores = [],
    titles = [];
  for (const cutoff of [35, 45]) {
    progress("総合点を読み取り中");
    const scoreImage = normalizeScore(
      cropRegion(image, [0.05, (anchor - 350) / 900, 0.405, 270 / 900], cutoff),
    );
    if (scoreImage) {
      await worker.setParameters({
        tessedit_pageseg_mode: "7",
        tessedit_char_whitelist: "0123456789.",
        user_defined_dpi: "150",
        tessedit_enable_doc_dict: "0",
        classify_enable_learning: "0",
      });
      const { data } = await worker.recognize(await encode(scoreImage));
      check();
      const text = data.text.trim(),
        digits = text.replace(".", "");
      if (
        /^\d{2,3}\.?\d{3}$/.test(text) &&
        digits.length === scoreImage.decimalIndex + 3
      ) {
        const value =
          digits.slice(0, scoreImage.decimalIndex) +
          "." +
          digits.slice(scoreImage.decimalIndex);
        if (Number(value) <= 100) scores.push(value);
      }
    }
    progress("曲名を読み取り中");
    await worker.setParameters({
      tessedit_pageseg_mode: "7",
      tessedit_char_whitelist: "",
      user_defined_dpi: "150",
      tessedit_enable_doc_dict: "0",
      classify_enable_learning: "0",
    });
    const { data } = await worker.recognize(
      await encode(
        cropRegion(image, [0.1, (anchor + 68) / 900, 0.37, 49 / 900], cutoff),
      ),
    );
    check();
    titles.push({
      text: cleanJapanese(data.text),
      confidence: data.confidence,
    });
  }
  const fromFull = fullTitle ? cleanJapanese(fullTitle.text) : "",
    agree =
      titles.length === 2 &&
      titles[0].text === titles[1].text &&
      titles.every((t) => t.confidence >= 40),
    matching = titles.find((t) => t.text === fromFull && t.confidence >= 40);
  const title = agree
    ? titles[0].text
    : matching?.text || fromFull || titles[0]?.text || "";
  // Preserve ambiguous punctuation for manual review instead of silently changing the title.
  const ambiguousPunctuation =
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]\s+[!！?？。、]/u.test(
      title,
    );
  const score = scores[0] || "",
    scoreStable = scores.length === 2 && scores[0] === scores[1];
  return {
    title,
    artist,
    date,
    score,
    evidence: {
      date: !!date && supported,
      title: !!(agree || matching) && !ambiguousPunctuation && supported,
      artist: !!artist && (fullArtist?.confidence || 0) >= 60 && supported,
      score: scoreStable && supported,
    },
    supported,
    unknown:
      !supported ||
      ambiguousPunctuation ||
      !scoreStable ||
      !(agree || matching) ||
      !title ||
      !artist ||
      (fullArtist?.confidence || 0) < 60,
    parserVersion: "screen-0.3",
  };
}

export async function readPhoto(
  worker,
  image,
  encode,
  progress = () => {},
  check = () => {},
) {
  const blue = detectScreen(image, "blue");
  let legacy;
  if (blue) {
    legacy = await readLegacyScreen(
      worker,
      rectify(image, blue),
      encode,
      progress,
      check,
    );
    check();
    if (legacy.unsupportedLayout)
      return (
        (await readUpperScreen(worker, image, encode, progress, check, true)) ||
        legacy
      );
    if (!legacy.unknown)
      return { ...legacy, parserVersion: "photo-0.7", path: "blue" };
  }
  const colored = detectScreen(image);
  if (!colored)
    return (
      legacy || {
        title: "",
        artist: "",
        date: "",
        score: "",
        unknown: true,
        parserVersion: "photo-0.7",
      }
    );
  const modern = await readScreen(
    worker,
    rectify(image, colored),
    encode,
    progress,
    check,
  );
  check();
  if (modern.unsupportedLayout)
    return (
      (await readUpperScreen(worker, image, encode, progress, check, true)) ||
      modern
    );
  const evidence = {},
    values = {};
  let conflict = false;
  for (const field of ["date", "title", "artist", "score"]) {
    const oldOK = legacy?.evidence?.[field] === true,
      newOK = modern.evidence?.[field] === true;
    const differs = oldOK && newOK && legacy[field] !== modern[field];
    conflict ||= differs;
    evidence[field] = (oldOK || newOK) && !differs;
    values[field] =
      field === "date" && newOK
        ? modern[field]
        : oldOK && (!/[_|]/.test(legacy[field]) || /[_|]/.test(modern[field]))
          ? legacy[field]
          : newOK
            ? modern[field]
            : modern[field] || legacy?.[field] || "";
  }
  if (
    [values.title, values.artist].some(
      (v) =>
        /^(前回|前々回|最高|全国平均|ゲスト|分析レポート)$/.test(v) ||
        /さん\s*$/.test(v),
    )
  ) {
    const upper = await readUpperScreen(worker, image, encode, progress, check);
    return (
      upper || {
        title: "",
        artist: "",
        date: "",
        score: "",
        unknown: true,
        unsupportedLayout: true,
        parserVersion: "photo-0.7",
      }
    );
  }
  if (conflict || !Object.values(evidence).every(Boolean)) {
    const upper = await readUpperScreen(worker, image, encode, progress, check);
    if (upper) return upper;
  }
  return {
    ...values,
    unknown: conflict || !Object.values(evidence).every(Boolean),
    parserVersion: "photo-0.7",
    path: "combined",
    evidence,
    diagnostics: { legacy, modern },
  };
}
