import { validDate } from "./domain.js";
import { categoryOptions, categoryMatches } from "./categories.js";

function totals(records) {
  const scored = records.filter(
    (p) =>
      p.status === "confirmed" &&
      Number.isInteger(p.scoreMilli) &&
      p.scoreMilli >= 0 &&
      p.scoreMilli <= 100000,
  );
  const dates = records
    .map((p) => p.sungDate)
    .filter((date) => date && validDate(date))
    .sort();
  const ranked = [...scored].sort(
    (a, b) =>
      b.scoreMilli - a.scoreMilli ||
      (b.sungDate || "").localeCompare(a.sungDate || "") ||
      a.id.localeCompare(b.id),
  );
  return {
    count: records.length,
    scoreCount: scored.length,
    mean: scored.length
      ? scored.reduce((sum, p) => sum + p.scoreMilli, 0) / scored.length / 1000
      : null,
    max: ranked.length ? ranked[0].scoreMilli / 1000 : null,
    min: ranked.length ? ranked.at(-1).scoreMilli / 1000 : null,
    highest: ranked[0] || null,
    lowest: ranked.at(-1) || null,
    days: new Set(dates).size,
    firstDate: dates[0] || null,
    lastDate: dates.at(-1) || null,
    songCount: new Set(records.map((p) => p.songId).filter(Boolean)).size,
    pending: records.filter((p) => p.status !== "confirmed").length,
  };
}
export function statistics(songs, performances, category = "all") {
  const selected = songs.filter((song) => categoryMatches(song, category));
  const ids = new Set(selected.map((song) => song.id));
  const records = performances.filter(
    (p) =>
      category === "all" ||
      ids.has(p.songId) ||
      (category === "none" && !p.songId),
  );
  const bySong = new Map(),
    byMonth = new Map(),
    byArtist = new Map();
  const songById = new Map(songs.map((song) => [song.id, song]));
  for (const record of records) {
    const artist =
      (
        songById.get(record.songId)?.artist ||
        record.artistCandidate ||
        ""
      ).trim() || "アーティスト不明";
    byArtist.set(artist, (byArtist.get(artist) || 0) + 1);
    if (!bySong.has(record.songId)) bySong.set(record.songId, []);
    bySong.get(record.songId).push(record);
    const month =
      record.sungDate && validDate(record.sungDate)
        ? record.sungDate.slice(0, 7)
        : "";
    if (!byMonth.has(month)) byMonth.set(month, []);
    byMonth.get(month).push(record);
  }
  return {
    ...totals(records),
    artists: [...byArtist]
      .map(([label, count]) => ({ label, count }))
      .sort(
        (a, b) => b.count - a.count || a.label.localeCompare(b.label, "ja"),
      ),
    songs: selected
      .filter((song) => bySong.has(song.id))
      .map((song) => ({ ...song, ...totals(bySong.get(song.id)) })),
    months: [...byMonth]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([month, items]) => ({ month, ...totals(items) })),
    categories: categoryOptions
      .map(([value, label]) => {
        const categoryIds = new Set(
          songs
            .filter((s) => categoryMatches(s, value || "none"))
            .map((s) => s.id),
        );
        return {
          value,
          label,
          ...totals(
            records.filter(
              (p) => categoryIds.has(p.songId) || (!value && !p.songId),
            ),
          ),
        };
      })
      .filter((item) => item.count),
    bands: [
      { label: "90点以上", min: 90000, max: 100001 },
      { label: "85〜89点台", min: 85000, max: 90000 },
      { label: "80〜84点台", min: 80000, max: 85000 },
      { label: "80点未満", min: 0, max: 80000 },
    ].map((band) => ({
      ...band,
      count: records.filter(
        (p) =>
          p.status === "confirmed" &&
          Number.isInteger(p.scoreMilli) &&
          p.scoreMilli >= band.min &&
          p.scoreMilli < band.max,
      ).length,
    })),
  };
}
