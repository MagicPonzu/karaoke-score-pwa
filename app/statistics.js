import { addWeightedScore, validDate } from "./domain.js";
import { categoryOptions, categoryMatches } from "./categories.js";
import { preferenceDefaults } from "./preferences.js";

const isScored = (p) =>
  p.status === "confirmed" &&
  Number.isInteger(p.scoreMilli) &&
  p.scoreMilli >= 0 &&
  p.scoreMilli <= 100000;

export const singingRateLimit = 20;
export const singingRateVisits = 5;
export const singingRateWeight = preferenceDefaults.previousWeight;

function rateOf(rows, visit) {
  const ranked = [...rows.values()]
    .filter((row) => row.eligible && visit - row.lastVisit < singingRateVisits)
    .map(({ song, sum, weight }) => ({ song, score: sum / weight }))
    .sort((a, b) => b.score - a.score || a.song.id.localeCompare(b.song.id))
    .slice(0, singingRateLimit);
  const count = ranked.length;
  return {
    score:
      count === singingRateLimit
        ? ranked.reduce((sum, row) => sum + row.score, 0) / count
        : null,
    count,
    rows: ranked,
  };
}

export function singingRate(songs, performances, { history = false } = {}) {
  const byId = new Map(songs.map((song) => [song.id, song]));
  const records = performances
    .filter((p) => byId.has(p.songId) && isScored(p) && validDate(p.sungDate))
    .sort(
      (a, b) =>
        a.sungDate.localeCompare(b.sungDate) ||
        (a.sameDayOrder || 0) - (b.sameDayOrder || 0) ||
        a.id.localeCompare(b.id),
    );
  const rows = new Map();
  const points = [];
  const decay = singingRateWeight / 100;
  let visit = 0;
  let visitDate;
  for (const [index, record] of records.entries()) {
    const { songId, sungDate, scoreMilli } = record;
    if (sungDate !== visitDate) {
      visit++;
      visitDate = sungDate;
    }
    let row = rows.get(songId);
    if (!row) {
      row = { song: byId.get(songId), sum: 0, weight: 0, firstDate: sungDate };
      rows.set(songId, row);
    }
    row.eligible = sungDate !== row.firstDate;
    row.lastVisit = visit;
    addWeightedScore(row, scoreMilli / 1000, decay);
    if (history && records[index + 1]?.sungDate !== sungDate) {
      const { score, count } = rateOf(rows, visit);
      if (score !== null || points.length)
        points.push({ date: sungDate, visit, score, count });
    }
  }
  return { ...rateOf(rows, visit), points };
}

export function scoreHistogram(records, binWidth = 1000) {
  const scores = records.filter(isScored).map((p) => p.scoreMilli);
  if (!scores.length) return [];
  const first = Math.floor(scores.reduce((a, b) => Math.min(a, b)) / binWidth),
    last = Math.floor(scores.reduce((a, b) => Math.max(a, b)) / binWidth);
  const bins = Array.from({ length: last - first + 1 }, (_, i) => ({
    lower: ((first + i) * binWidth) / 1000,
    upper: ((first + i + 1) * binWidth) / 1000,
    count: 0,
  }));
  for (const score of scores)
    bins[Math.floor(score / binWidth) - first].count++;
  return bins;
}

export function scoreRankings(records) {
  const scored = records.filter(isScored);
  const tie = (a, b) =>
    (b.sungDate || "").localeCompare(a.sungDate || "") ||
    a.id.localeCompare(b.id);
  const ranked = (direction) =>
    [...scored]
      .sort((a, b) => direction * (a.scoreMilli - b.scoreMilli) || tie(a, b))
      .slice(0, 3)
      .map((record, i, rows) => ({
        ...record,
        rank: rows.findIndex((p) => p.scoreMilli === record.scoreMilli) + 1,
      }));
  return { top: ranked(-1), worst: ranked(1) };
}

function totals(records) {
  const scored = records.filter(isScored);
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
export function statistics(songs, performances, category = "all", binWidth) {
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
    histogram: scoreHistogram(records, binWidth),
    rankings: scoreRankings(records),
  };
}
