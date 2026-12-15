import { scoreAccumulator, validDate } from "./domain.js";
import {
  compareAddedOrder,
  compareHistory,
  compareSingingRecency,
} from "./preferences.js";
import { categoryOptions, categoryMatches } from "./categories.js";

const isScored = (p) =>
  p.status === "confirmed" &&
  Number.isInteger(p.scoreMilli) &&
  p.scoreMilli >= 0 &&
  p.scoreMilli <= 100000;

export const singingRateLimit = 10;
const recentRateVisits = 5;
export const provisionalRateMinimum = 5;
const byRateScore = (a, b) =>
  b.score - a.score ||
  compareSingingRecency(a.lastRecord, b.lastRecord) ||
  a.song.id.localeCompare(b.song.id);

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
      return {
        date,
        records: records.sort((a, b) => compareAddedOrder(b, a)),
        songCount,
        mean,
      };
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

const recentCutoff = (visit) => visit - recentRateVisits + 1;

function rateGroups(scores, visit, limit = singingRateLimit) {
  const ranked = scores.sort(byRateScore);
  return {
    allTime: ranked.slice(0, limit),
    recent: ranked
      .filter((row) => row.lastVisit >= recentCutoff(visit))
      .slice(0, limit),
  };
}

function summarizeRate({ allTime, recent }) {
  const mean = (rows) =>
    rows.reduce((sum, row) => sum + row.score, 0) / rows.length;
  const count = allTime.length + recent.length;
  const score =
    allTime.length >= provisionalRateMinimum && recent.length
      ? (mean(allTime) + mean(recent)) / 2
      : null;
  return {
    score,
    count,
    provisional: score !== null && count < 2 * singingRateLimit,
    allTime,
    recent,
  };
}

function eligibleRateScores(rows) {
  return [...rows.values()]
    .filter((row) => row.eligible)
    .map(({ song, points, lastRecord, lastVisit }) => ({
      song,
      score: points.score,
      lastRecord,
      lastVisit,
    }));
}

export function singingRate(
  songs,
  performances,
  { history = false, suggestions = false, settings } = {},
) {
  const byId = new Map(songs.map((song) => [song.id, song]));
  const records = performances
    .filter((p) => byId.has(p.songId) && isScored(p) && validDate(p.sungDate))
    .sort(
      (a, b) =>
        a.sungDate.localeCompare(b.sungDate) ||
        a.songId.localeCompare(b.songId) ||
        compareHistory(b, a),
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
        ...(suggestions ? { scores: [] } : {}),
      };
      rows.set(songId, row);
    }
    row.eligible = sungDate !== row.firstDate;
    row.lastVisit = visit;
    if (!row.lastRecord || compareSingingRecency(record, row.lastRecord) < 0)
      row.lastRecord = record;
    row.points.add(scoreMilli);
    row.scores?.push(scoreMilli);
    if (history && records[index + 1]?.sungDate !== sungDate) {
      const rate = summarizeRate(rateGroups(eligibleRateScores(rows), visit));
      if (rate.score !== null || points.length)
        points.push({ date: sungDate, visit, ...rate });
    }
  }
  const scores = eligibleRateScores(rows);
  const rate = summarizeRate(rateGroups(scores, visit));
  if (suggestions)
    rate.suggestions = visitDate
      ? nextRateSuggestions(rows, scores, visit, visitDate, settings)
      : [];
  return { ...rate, points };
}

function nextRateSuggestions(rows, scores, visit, visitDate, settings) {
  // Keep one replacement in each pool in case the candidate is already in it.
  const nextGroups = rateGroups(scores, visit + 1, singingRateLimit + 1);
  const baseline = summarizeRate({
    allTime: nextGroups.allTime.slice(0, singingRateLimit),
    recent: nextGroups.recent.slice(0, singingRateLimit),
  });
  const adoptedAllTime = new Set(baseline.allTime.map(({ song }) => song.id));
  const adoptedRecent = new Set(baseline.recent.map(({ song }) => song.id));
  const nextDate = new Date(Date.parse(visitDate) + 86400000)
    .toISOString()
    .slice(0, 10);
  const candidates = [];
  for (const row of rows.values()) {
    if (adoptedAllTime.has(row.song.id) && adoptedRecent.has(row.song.id))
      continue;
    const singleDay = !row.eligible;
    const points = scoreAccumulator(settings);
    for (const score of row.scores) points.add(score);
    const assumed = row.scores.at(-1);
    points.add(assumed);
    const assumedRow = {
      song: row.song,
      score: points.score,
      lastRecord: { sungDate: nextDate },
    };
    const withCandidate = (pool) =>
      [...pool.filter(({ song }) => song.id !== row.song.id), assumedRow]
        .sort(byRateScore)
        .slice(0, singingRateLimit);
    const forecast = summarizeRate({
      allTime: withCandidate(nextGroups.allTime),
      recent: withCandidate(nextGroups.recent),
    });
    const gain =
      baseline.score !== null &&
      forecast.score !== null &&
      baseline.provisional === forecast.provisional
        ? Number(forecast.score.toFixed(3)) - Number(baseline.score.toFixed(3))
        : null;
    if ((gain ?? 0) <= 0 && forecast.count <= baseline.count) continue;
    candidates.push({
      song: row.song,
      singleDay,
      assumed: assumed / 1000,
      representative: points.score,
      lastRecord: row.lastRecord,
      forecast: forecast.score,
      provisional: forecast.provisional,
      count: forecast.count,
      allTimeCount: forecast.allTime.length,
      recentCount: forecast.recent.length,
      gain,
    });
  }
  return candidates
    .sort(
      (a, b) =>
        b.count - a.count ||
        (b.gain ?? 0) - (a.gain ?? 0) ||
        b.representative - a.representative ||
        compareSingingRecency(a.lastRecord, b.lastRecord) ||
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

export function dailyScoreDistributions(songs, performances, category = "all") {
  const days = new Map();
  for (const p of categoryRecords(songs, performances, category)) {
    if (!isScored(p) || !p.sungDate || !validDate(p.sungDate)) continue;
    if (!days.has(p.sungDate)) days.set(p.sungDate, []);
    days.get(p.sungDate).push(p.scoreMilli);
  }
  return [...days.keys()].sort().map((date) => {
    const scores = days.get(date).sort((a, b) => a - b);
    const quantile = (fraction) => {
      const position = (scores.length - 1) * fraction;
      const lower = Math.floor(position);
      const upper = Math.ceil(position);
      return (
        (scores[lower] + (scores[upper] - scores[lower]) * (position - lower)) /
        1000
      );
    };
    return {
      date,
      count: scores.length,
      min: scores[0] / 1000,
      q1: quantile(0.25),
      median: quantile(0.5),
      q3: quantile(0.75),
      max: scores.at(-1) / 1000,
    };
  });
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
