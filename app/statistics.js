import { scoreAccumulator, validDate } from "./domain.js";
import { compareHistory } from "./preferences.js";
import { categoryOptions, categoryMatches } from "./categories.js";

const isScored = (p) =>
  p.status === "confirmed" &&
  Number.isInteger(p.scoreMilli) &&
  p.scoreMilli >= 0 &&
  p.scoreMilli <= 100000;

export const singingRateLimit = 20;
export const provisionalRateMinimum = 5;
export const rateFreshnessDays = 90;
const legacyRateVisits = 5;
const byRateScore = (a, b) =>
  b.score - a.score || a.song.id.localeCompare(b.song.id);

export function performanceFeedback(record, records) {
  if (!record.songId || !isScored(record)) return null;
  const past = records
    .filter(
      (p) =>
        p.songId === record.songId &&
        isScored(p) &&
        compareHistory(p, record) > 0,
    )
    .sort(compareHistory);
  if (!past.length) return { kind: "first" };
  const best = past.reduce((max, p) => Math.max(max, p.scoreMilli), 0);
  if (record.scoreMilli >= best)
    return { kind: "best", difference: record.scoreMilli - best };
  return {
    kind: "previous",
    difference: record.scoreMilli - past[0].scoreMilli,
  };
}

export function recordsByDay(performances) {
  const days = new Map();
  for (const p of performances) {
    if (!p.sungDate || !validDate(p.sungDate)) continue;
    if (!days.has(p.sungDate)) days.set(p.sungDate, []);
    days.get(p.sungDate).push(p);
  }
  return [...days]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, records]) => {
      const scored = records.filter(isScored);
      const songCount = new Set(records.map((p) => p.songId).filter(Boolean))
        .size;
      const mean = scored.length
        ? scored.reduce((total, p) => total + p.scoreMilli, 0) /
          scored.length /
          1000
        : null;
      return { date, records, songCount, mean };
    });
}

function categoryRecords(songs, performances, category) {
  if (category === "all") return performances;
  const ids = new Set(
    songs
      .filter((song) => categoryMatches(song, category))
      .map((song) => song.id),
  );
  return performances.filter(
    (p) => ids.has(p.songId) || (category === "none" && !p.songId),
  );
}

function rankScores(scores, legacy, asOf) {
  const ranked = scores
    .sort(
      legacy
        ? byRateScore
        : (a, b) => b.lastDate.localeCompare(a.lastDate) || byRateScore(a, b),
    )
    .slice(0, singingRateLimit);
  const count = ranked.length;
  const minimum = legacy ? singingRateLimit : provisionalRateMinimum;
  const score =
    count >= minimum
      ? ranked.reduce((sum, row) => sum + row.score, 0) / count
      : null;
  if (legacy)
    return {
      score,
      count,
      rows: ranked.map(({ song, score }) => ({ song, score })),
    };
  const end = Date.parse(asOf);
  return {
    score,
    count,
    provisional: score !== null && count < singingRateLimit,
    ...(asOf && {
      freshCount: ranked.filter(({ lastDate }) => {
        const age = end - Date.parse(lastDate);
        return age >= 0 && age < rateFreshnessDays * 86400000;
      }).length,
    }),
    rows: ranked,
  };
}

function rateOf(rows, visit, legacy, asOf) {
  const scores = [...rows.values()]
    .filter(
      (row) =>
        row.eligible && (!legacy || visit - row.lastVisit < legacyRateVisits),
    )
    .map(({ song, points, lastDate }) => ({
      song,
      score: points.score,
      lastDate,
    }));
  return rankScores(scores, legacy, asOf);
}

export function singingRate(
  songs,
  performances,
  { history = false, suggestions = false, settings, legacy = false, asOf } = {},
) {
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
      row = {
        song: byId.get(songId),
        points: scoreAccumulator(settings),
        firstDate: sungDate,
        ...(suggestions && !legacy ? { scores: [] } : {}),
      };
      rows.set(songId, row);
    }
    row.eligible = sungDate !== row.firstDate;
    row.lastVisit = visit;
    row.lastDate = sungDate;
    row.points.add(scoreMilli);
    row.scores?.push(scoreMilli);
    if (history && records[index + 1]?.sungDate !== sungDate) {
      const rate = rateOf(rows, visit, legacy, sungDate);
      if (rate.score !== null || points.length)
        points.push({ date: sungDate, visit, ...rate });
    }
  }
  const rate = rateOf(rows, visit, legacy, asOf ?? visitDate);
  if (suggestions && !legacy)
    rate.suggestions = visitDate
      ? nextRateSuggestions(rows, rate, visitDate, settings)
      : [];
  return { ...rate, points };
}

function nextRateSuggestions(rows, baseline, visitDate, settings) {
  const adopted = new Set(baseline.rows.map(({ song }) => song.id));
  const nextDate = new Date(Date.parse(visitDate) + 86400000)
    .toISOString()
    .slice(0, 10);
  const candidates = [];
  for (const row of rows.values()) {
    if (adopted.has(row.song.id)) continue;
    const singleDay = !row.eligible;
    const points = scoreAccumulator(settings);
    for (const score of row.scores) points.add(score);
    const assumed = row.scores.at(-1);
    points.add(assumed);
    const forecast = rankScores(
      [
        ...baseline.rows,
        { song: row.song, score: points.score, lastDate: nextDate },
      ],
      false,
    );
    const gain =
      baseline.score !== null &&
      forecast.score !== null &&
      baseline.provisional === forecast.provisional
        ? Number(forecast.score.toFixed(3)) - Number(baseline.score.toFixed(3))
        : null;
    if (gain !== null && gain <= 0 && forecast.count === baseline.count)
      continue;
    candidates.push({
      song: row.song,
      singleDay,
      assumed: assumed / 1000,
      representative: points.score,
      forecast: forecast.score,
      provisional: forecast.provisional,
      count: forecast.count,
      gain,
    });
  }
  return candidates
    .sort(
      (a, b) =>
        b.count - a.count ||
        (b.gain ?? 0) - (a.gain ?? 0) ||
        b.representative - a.representative ||
        a.song.id.localeCompare(b.song.id),
    )
    .slice(0, 5);
}

export function statisticsHistory(songs, performances, category = "all") {
  const records = categoryRecords(songs, performances, category)
    .filter((p) => p.sungDate && validDate(p.sungDate))
    .sort((a, b) => a.sungDate.localeCompare(b.sungDate));
  const points = [];
  const knownSongs = new Set();
  let sum = 0;
  let scored = 0;
  for (const [index, record] of records.entries()) {
    if (record.songId) knownSongs.add(record.songId);
    if (isScored(record)) {
      sum += record.scoreMilli;
      scored++;
    }
    if (records[index + 1]?.sungDate !== record.sungDate) {
      points.push({
        date: record.sungDate,
        visit: points.length + 1,
        mean: scored ? sum / scored / 1000 : null,
        count: index + 1,
        songCount: knownSongs.size,
      });
    }
  }
  return points;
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
  const records = categoryRecords(selected, performances, category);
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
