import { validDate } from "./domain.js";
// Experimental extraction, not validated against the supplied photos yet.
export function extract(data, width, height) {
  const lines = (data.blocks || []).flatMap((b) =>
    (b.paragraphs || []).flatMap((p) => p.lines || []),
  );
  const text = lines.map((l) => l.text).join("\n") || data.text || "";
  const dates = [
    ...text.matchAll(
      /(20\d{2})\s*[年/.-]\s*(\d{1,2})\s*[月/.-]\s*(\d{1,2})\s*日?/g,
    ),
  ]
    .map((m) => `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`)
    .filter(validDate);
  const date = [...new Set(dates)].length === 1 ? dates[0] : "";
  const scores = lines
    .filter(
      (l) =>
        l.bbox.x0 < width * 0.55 &&
        l.bbox.y0 < height * 0.6 &&
        !/平均|ボーナス/.test(l.text),
    )
    .flatMap((l) =>
      [...l.text.matchAll(/(?<![\d.])(\d{2,3}\.\d{3})(?!\d)/g)]
        .filter((m) => Number(m[1]) <= 100)
        .map((m) => ({ value: m[1], line: l })),
    );
  const score = scores.length === 1 ? scores[0] : null;
  let title = "",
    artist = "";
  if (score) {
    const below = lines
      .filter(
        (l) =>
          l.bbox.y0 >= score.line.bbox.y1 &&
          l.bbox.y0 < score.line.bbox.y1 + height * 0.2 &&
          l.bbox.x0 < width * 0.55 &&
          !/平均|ボーナス|\d{2,}|分析|採点/.test(l.text),
      )
      .sort((a, b) => a.bbox.y0 - b.bbox.y0);
    if (below.length >= 2) {
      title = below[0].text.trim();
      artist = below[1].text.trim();
    }
  }
  return {
    title,
    artist,
    date,
    score: score?.value || "",
    dateCandidate: !date
      ? text.match(/\d{1,2}[/月]\d{1,2}日?/)?.[0] || null
      : null,
    unknown: true,
    parserVersion: "experimental-0.1",
  };
}
