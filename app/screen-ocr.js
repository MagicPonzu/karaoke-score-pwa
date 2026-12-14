const photoFields = ["date", "title", "artist", "score"];
export function combinePhotoReads(primary, detail) {
  if (primary.layout && detail.layout && primary.layout !== detail.layout)
    return { ...primary, unknown: true, conflictingViews: true };
  const mismatch = photoFields.some(
    (k) => primary[k] && detail[k] && primary[k] !== detail[k],
  );
  const useDetail =
    detail.supported === true && primary.unsupportedLayout === true;
  const values = {},
    evidence = {};
  for (const k of photoFields) {
    const newer = useDetail || (!primary[k] && detail[k]);
    const source = newer ? detail : primary;
    values[k] = source[k] || "";
    evidence[k] =
      !!source.evidence?.[k] &&
      !(primary[k] && detail[k] && primary[k] !== detail[k]);
  }
  return {
    ...primary,
    ...values,
    layout: primary.layout || detail.layout,
    supported: primary.supported || detail.supported,
    unknown: primary.unknown || detail.unknown || mismatch,
    conflictingViews: mismatch,
    evidence,
    parserVersion: "photo-0.8",
    path: "preview-and-detail",
    diagnostics: { preview: primary, detail },
  };
}

import {
  readUpperScreen,
  readAlternateUpperScore,
  bonusFamily,
} from "./upper-layout.js";
import {
  cropRegion,
  normalizeScore,
  colorRegion,
  detectScreen,
  recoverScreen,
  rectify,
} from "./vision.js";
import { readWowPanel, readWowTitle } from "./wow-layout.js";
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
  captureDate = "",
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
  if (
    bonusFamily(scan.text) ||
    /感性|A[i1l].{0,8}ボーナス/iu.test(scan.text.replace(/\s/g, ""))
  )
    return {
      title: "",
      artist: "",
      date: "",
      score: "",
      unknown: true,
      unsupportedLayout: true,
      parserVersion: "photo-0.8",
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
  const partialScore = consensus(results.score, true);
  if (supported && partialScore.stable)
    check({
      title: "",
      artist: "",
      date: "",
      score: partialScore.value,
      unknown: true,
      supported: true,
      parserVersion: "photo-0.8",
    });
  for (const [field, region] of [
    ["date", [0.33, 0.43, 0.2, 0.14]],
    ["title", [0.06, 0.56, 0.44, 0.075]],
    ["artist", [0.06, 0.635, 0.44, 0.065]],
  ]) {
    if (captureDate && field === "date") continue;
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
    const partial = Object.fromEntries(
      Object.entries(results).map(([k, items]) => [
        k,
        consensus(items, k === "score").value,
      ]),
    );
    if (supported)
      check({
        ...partial,
        diagnostics: { results },
        supported: true,
        unknown: true,
        parserVersion: "photo-0.8",
      });
  }
  const selected = Object.fromEntries(
    Object.entries(results).map(([k, v]) => {
      if (captureDate && k === "date")
        return [k, { value: captureDate, stable: true }];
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
  captureDate = "",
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
  if (
    bonusFamily(scan.text) ||
    /感性|A[i1l].{0,8}ボーナス/iu.test(scan.text.replace(/\s/g, ""))
  )
    return {
      title: "",
      artist: "",
      date: "",
      score: "",
      unknown: true,
      unsupportedLayout: true,
      parserVersion: "photo-0.8",
    };
  const lines = linesOf(scan),
    dateLines = captureDate
      ? []
      : lines.filter(
          (l) =>
            parsedDate(l.text) &&
            l.bbox.x0 > image.width * 0.3 &&
            l.bbox.x0 < image.width * 0.6 &&
            l.bbox.y0 > image.height * 0.4 &&
            l.bbox.y0 < image.height * 0.6,
        );
  if (!captureDate && dateLines.length !== 1)
    return {
      title: "",
      artist: "",
      date: "",
      score: "",
      unknown: true,
      parserVersion: "screen-0.3",
    };
  const averageLabel =
    captureDate &&
    lines.find(
      (line) =>
        /全国\s*平均/.test(line.text) &&
        line.bbox.x0 < image.width * 0.3 &&
        line.bbox.y0 > image.height * 0.4 &&
        line.bbox.y0 < image.height * 0.6,
    );
  const anchor =
      dateLines[0]?.bbox.y0 ?? averageLabel?.bbox.y0 ?? image.height * 0.49,
    date = captureDate || parsedDate(dateLines[0].text),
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
  if (supported && scores.length === 2 && scores[0] === scores[1])
    check({
      title: fullTitle ? cleanJapanese(fullTitle.text) : "",
      artist,
      date,
      score: scores[0],
      unknown: true,
      supported: true,
      parserVersion: "photo-0.8",
    });
  let dateReads = [],
    dateStable = Boolean(captureDate),
    chosenDate = date;
  if (!captureDate) {
    dateReads = [
      { value: date, confidence: dateLines[0].confidence, source: "full" },
    ];
    const dateBox = dateLines[0].bbox;
    for (const cutoff of [70, 100, 130]) {
      const region = [
        (dateBox.x0 - 6) / image.width,
        (dateBox.y0 - 6) / image.height,
        (dateBox.x1 - dateBox.x0 + 12) / image.width,
        (dateBox.y1 - dateBox.y0 + 12) / image.height,
      ];
      const pixels = textRegion(image, region, cutoff, 1);
      if (!pixels) continue;
      await worker.setParameters({
        tessedit_pageseg_mode: "7",
        tessedit_char_whitelist: "0123456789/.-",
      });
      const { data } = await worker.recognize(await encode(pixels));
      check();
      dateReads.push({
        value: parsedDate(data.text),
        confidence: data.confidence,
        source: "green",
      });
    }
    await worker.setParameters({
      tessedit_pageseg_mode: "7",
      tessedit_char_whitelist: "0123456789/.-",
    });
    const rawDate = await worker.recognize(
      await encode(
        colorRegion(image, [
          (dateBox.x0 - 6) / image.width,
          (dateBox.y0 - 6) / image.height,
          (dateBox.x1 - dateBox.x0 + 12) / image.width,
          (dateBox.y1 - dateBox.y0 + 12) / image.height,
        ]),
      ),
    );
    check();
    dateReads.push({
      value: parsedDate(rawDate.data.text),
      confidence: rawDate.data.confidence,
      source: "raw",
    });
    const dateChoice = consensus(
        dateReads.filter((i) => i.confidence >= 75),
        true,
      ),
      dateStable =
        dateChoice.stable &&
        new Set(
          dateReads
            .filter((i) => i.value === dateChoice.value && i.confidence >= 75)
            .map((i) => i.source),
        ).size >= 2;
    chosenDate = dateStable ? dateChoice.value : date;
  }

  const artistReads = [
    { value: artist, confidence: fullArtist?.confidence || 0, source: "full" },
  ];
  for (const [channel, cutoff] of [
    [1, 70],
    [1, 100],
    [0, 45],
  ]) {
    const pixels = textRegion(
      image,
      [0.06, (anchor + 110) / image.height, 0.44, 80 / image.height],
      cutoff,
      channel,
    );
    if (!pixels) continue;
    await worker.setParameters({
      tessedit_pageseg_mode: "7",
      tessedit_char_whitelist: "",
    });
    const { data } = await worker.recognize(await encode(pixels));
    check();
    artistReads.push({
      value: cleanJapanese(data.text),
      confidence: data.confidence,
      source: channel === 1 ? "green" : "red",
    });
  }
  const artistChoice = consensus(artistReads),
    artistStable = artistChoice.stable && artistChoice.value === artist;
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
    artist: artistChoice.stable ? artistChoice.value : artist,
    date: chosenDate,
    score,
    evidence: {
      date: !!date && dateStable && chosenDate === date && supported,
      title: !!(agree || matching) && !ambiguousPunctuation && supported,
      artist: !!artist && artistStable && supported,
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
      !artistStable ||
      !dateStable ||
      chosenDate !== date,
    parserVersion: "screen-0.3",
    diagnostics: {
      results: {
        date: dateReads,
        artist: artistReads,
        title: [
          {
            value: fromFull,
            confidence: fullTitle?.confidence || 0,
            source: "full",
          },
          ...titles.map((t) => ({
            value: t.text,
            confidence: t.confidence,
            source: "crop",
          })),
        ],
      },
    },
  };
}

async function readSinglePhoto(
  worker,
  image,
  encode,
  progress = () => {},
  check = () => {},
  captureDate = "",
) {
  const frame = detectScreen(image);
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const smallScreen = (quad) =>
    Math.max(distance(quad[0], quad[1]), distance(quad[3], quad[2])) <
    image.width * 0.42;
  let blue, recovered;
  let correction = frame?.fitted ? frame : null;
  if (!correction && (check.remainingMs?.() ?? Infinity) >= 4000) {
    if (frame) blue = detectScreen(image, "blue");
    recovered = recoverScreen(image, frame, blue);
    // On the fallback path, only prioritize rectification when the normal
    // preview has little screen detail. Larger screens can use the raw layout.
    if (recovered && smallScreen(recovered)) correction = recovered;
  }
  const needsCorrection =
    correction &&
    (() => {
      const frame = correction;
      const top = distance(frame[0], frame[1]),
        bottom = distance(frame[3], frame[2]),
        left = distance(frame[0], frame[3]),
        right = distance(frame[1], frame[2]);
      const ratio = (a, b) => Math.max(a, b) / Math.min(a, b);
      return (
        Math.max(
          Math.abs(frame[1][1] - frame[0][1]) / top,
          Math.abs(frame[2][1] - frame[3][1]) / bottom,
        ) > 0.12 ||
        ratio(top, bottom) > 1.18 ||
        ratio(left, right) > 1.18 ||
        smallScreen(frame)
      );
    })();
  // Avoid an extra resampling when the screen is already large and nearly frontal.
  const upperFrame = needsCorrection ? rectify(image, correction) : image;
  const upperFirst = await readUpperScreen(
    worker,
    upperFrame,
    encode,
    progress,
    check,
    false,
    false,
    { captureDate },
  );
  check();
  if (upperFirst) {
    const result = { ...upperFirst, path: "geometry-upper" };
    if (
      !result.score &&
      !needsCorrection &&
      recovered &&
      (check.remainingMs?.() ?? Infinity) >= 1300
    ) {
      check(result);
      progress("画面の傾きを直して点数を読み取り中");
      const family = result.layout === "heart-bonus" ? "heart" : "gold";
      const score = await readAlternateUpperScore(
        worker,
        rectify(image, recovered),
        family,
        encode,
        check,
      );
      if (score) return { ...result, score, unknown: true };
    }
    return result;
  }
  if (blue === undefined) blue = detectScreen(image, "blue");
  let legacy;
  if (blue) {
    legacy = await readLegacyScreen(
      worker,
      rectify(image, blue),
      encode,
      progress,
      check,
      captureDate,
    );
    check({ ...legacy, unknown: true });
    if (legacy.unsupportedLayout)
      return (
        (await readUpperScreen(
          worker,
          upperFrame,
          encode,
          progress,
          check,
          true,
          false,
          { captureDate },
        )) || legacy
      );
    if (
      legacy.supported &&
      legacy.evidence?.score === true &&
      ["title", "artist", "date", "score"].every((k) => legacy[k]) &&
      !/[_|]/.test(legacy.title + legacy.artist)
    )
      return { ...legacy, parserVersion: "photo-0.8", path: "blue" };
  }
  const colored = frame;
  if (!colored)
    return (
      legacy || {
        title: "",
        artist: "",
        date: "",
        score: "",
        unknown: true,
        parserVersion: "photo-0.8",
      }
    );
  const modern = await readScreen(
    worker,
    rectify(image, colored),
    encode,
    progress,
    check,
    captureDate,
  );
  check();
  if (modern.unsupportedLayout)
    return (
      (await readUpperScreen(
        worker,
        upperFrame,
        encode,
        progress,
        check,
        true,
        false,
        { captureDate },
      )) || modern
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
    const upper = await readUpperScreen(
      worker,
      upperFrame,
      encode,
      progress,
      check,
      false,
      false,
      { captureDate },
    );
    return (
      upper || {
        title: "",
        artist: "",
        date: "",
        score: "",
        unknown: true,
        unsupportedLayout: true,
        parserVersion: "photo-0.8",
      }
    );
  }
  if (conflict || !Object.values(evidence).every(Boolean)) {
    const upper = await readUpperScreen(
      worker,
      upperFrame,
      encode,
      progress,
      check,
      false,
      false,
      { captureDate },
    );
    if (upper) return upper;
  }
  return {
    ...values,
    unknown: conflict || !Object.values(evidence).every(Boolean),
    parserVersion: "photo-0.8",
    path: "combined",
    supported: !!(legacy?.supported || modern.supported),
    evidence,
    diagnostics: { legacy, modern },
  };
}

export async function readPhoto(
  worker,
  image,
  encode,
  progress = () => {},
  check = () => {},
  options = {},
) {
  const { detailImage, wowImage, captureDate = "" } = options;
  const wow = await readWowPanel(
    worker,
    wowImage,
    encode,
    progress,
    check,
    captureDate,
  );
  if (wow) {
    options.onCandidate?.(wow);
    return wow;
  }
  const wowTitle = await readWowTitle(worker, wowImage, encode, check);
  const withWowTitle = (candidate) =>
    wowTitle &&
    candidate?.layout === "heart-bonus" &&
    candidate.score &&
    !candidate.title
      ? { ...candidate, title: wowTitle }
      : candidate;
  const checkWithTitle = wowTitle
    ? (candidate) => check(withWowTitle(candidate))
    : check;
  if (wowTitle) checkWithTitle.remainingMs = check.remainingMs;
  // Read the screen crop first only for portrait photos. A full landscape
  // preview is already useful and keeps its existing order of passes.
  const cropFirst = detailImage && image.height > image.width;
  const first = cropFirst ? detailImage : image;
  const second = cropFirst ? image : detailImage;
  const firstRead = await readSinglePhoto(
    worker,
    first,
    encode,
    progress,
    checkWithTitle,
    captureDate,
  );
  const primary = captureDate ? { ...firstRead, date: captureDate } : firstRead;
  options.onCandidate?.(withWowTitle(primary));
  check();
  if (
    !second ||
    (check.remainingMs?.() ?? Infinity) < 2500 ||
    (primary.layout &&
      ["title", "artist", "date", "score"].every((k) => primary[k]))
  )
    return withWowTitle(primary);
  progress(
    cropFirst
      ? "写真全体から読み取りを補っています"
      : "元の解像度で読み取りを補っています",
  );
  const detail = await readSinglePhoto(
    worker,
    second,
    encode,
    progress,
    checkWithTitle,
    captureDate,
  );
  const result = withWowTitle(combinePhotoReads(primary, detail));
  options.onCandidate?.(result);
  return result;
}
