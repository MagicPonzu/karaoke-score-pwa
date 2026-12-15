import { validCategory } from "./categories.js";
import {
  compareAddedOrder,
  compareHistory,
  preferences,
} from "./preferences.js";
export const FORMAT = "karaoke-score-backup";
export const reasons = {
  missing: "未入力の項目があります",
  unknown: "読み取り内容を確認してください",
  duplicate: "同じ写真・記録の可能性",
  order: "同日の順番が不明",
  future: "未来の日付です",
};
export const key = (title, artist) =>
  JSON.stringify(
    [title, artist].map((v) => v.normalize("NFC").trim().replace(/\s+/gu, " ")),
  );
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export function validDate(v) {
  const d = new Date(`${v}T00:00:00Z`);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    v.slice(0, 4) !== "0000" &&
    Number.isFinite(d.getTime()) &&
    d.toISOString().slice(0, 10) === v
  );
}
export function scoreValue(v) {
  if (!v.trim()) return null;
  if (!/^\d{1,3}(\.\d{1,3})?$/.test(v) || Number(v) > 100)
    throw Error("点数は0〜100、小数3桁までで入力してください。");
  return Math.round(Number(v) * 1000);
}
export function validKeyShift(value) {
  return Number.isInteger(value) && value >= -12 && value <= 12;
}

export function addWeightedScore(totals, score, decay) {
  totals.sum = score + decay * totals.sum;
  totals.weight = 1 + decay * totals.weight;
}

export function scoreAccumulator(options) {
  const config = preferences(options);
  const decay =
    config.averageMode === "weighted" ? config.previousWeight / 100 : 1;
  const limit = config.averageMode === "recent" ? config.recentCount : 0;
  const totals = { sum: 0, weight: 0 };
  const recent = limit ? [] : null;
  let index = 0;
  return {
    add(scoreMilli) {
      if (recent) {
        if (recent.length === limit) {
          totals.sum -= recent[index];
          totals.weight--;
        }
        recent[index] = scoreMilli;
        index = (index + 1) % limit;
        totals.sum += scoreMilli;
        totals.weight++;
      } else {
        addWeightedScore(totals, scoreMilli / 1000, decay);
      }
    },
    get score() {
      return totals.weight
        ? totals.sum / totals.weight / (recent ? 1000 : 1)
        : null;
    },
  };
}

export function average(records, options) {
  const eligible = records
    .filter(
      (p) =>
        p.status === "confirmed" &&
        Number.isInteger(p.scoreMilli) &&
        p.scoreMilli >= 0 &&
        p.scoreMilli <= 100000,
    )
    .sort((a, b) => compareHistory(b, a));
  const total = scoreAccumulator(options);
  for (const p of eligible) total.add(p.scoreMilli);
  return total.score;
}
export const empty = () => ({ songs: [], performances: [] });
export const lastAddedOrder = (records) =>
  records.reduce((last, p) => Math.max(last, p.addedOrder ?? 0), 0);

export function normalizeAddedOrder(records, reserve = 1) {
  if (
    records.every((p) => p.addedOrder !== undefined) &&
    Number.isSafeInteger(lastAddedOrder(records) + reserve)
  )
    return records;
  // Old records have creation times; for tied times the stored array is the fallback.
  const sorted = [...records].sort((a, b) => compareAddedOrder(b, a));
  const order = new Map(sorted.map((p, i) => [p.id, i + 1]));
  return records.map((p) => ({ ...p, addedOrder: order.get(p.id) }));
}

export function compact(data) {
  data.songs = data.songs.filter((s) =>
    data.performances.some((p) => p.songId === s.id),
  );
  const groups = new Map();
  for (const p of data.performances.filter((p) => p.sameDayOrder !== null)) {
    const k = JSON.stringify([p.songId, p.sungDate]);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  for (const ps of groups.values())
    ps.sort((a, b) => a.sameDayOrder - b.sameDayOrder).forEach(
      (p, i) => (p.sameDayOrder = i + 1),
    );
}
export function saveRecord(
  input,
  original,
  existing = null,
  { acknowledged = false, keepSeparate = false } = {},
) {
  const data = structuredClone(original),
    at = new Date().toISOString();
  data.performances = normalizeAddedOrder(data.performances);
  const p = existing
    ? structuredClone(data.performances.find((p) => p.id === existing))
    : {
        id: crypto.randomUUID(),
        createdAt: at,
        addedOrder: lastAddedOrder(data.performances) + 1,
        source: "manual",
        sourceHash: null,
        parserVersion: null,
        dateCandidate: null,
        scoreCandidate: null,
        duplicateResolution: "unreviewed",
        reviewReasons: [],
        sameDayOrder: null,
      };
  if (!p) throw Error("記録が変更されました。開き直してください。");
  const oldGroup = JSON.stringify([p.songId, p.sungDate]);
  const title = input.title.trim(),
    artist = input.artist.trim(),
    date = input.date || null;
  if (title.length > 1000 || artist.length > 1000)
    throw Error("曲名とアーティストは1000文字以内で入力してください。");
  if (date && !validDate(date)) throw Error("実在する日付を入力してください。");
  if (input.category !== undefined && !validCategory(input.category))
    throw Error("カテゴリを選び直してください。");
  if (input.keyShift !== undefined) {
    const shift = input.keyShift === "" ? null : Number(input.keyShift);
    if (shift !== null && !validKeyShift(shift))
      throw Error("キーは−12〜＋12から選んでください。");
    if (shift === null) delete p.keyShift;
    else p.keyShift = shift;
  }
  if (input.note !== undefined) {
    const note = input.note.trim();
    if (note.length > 500)
      throw Error("歌唱メモは500文字以内で入力してください。");
    if (note) p.note = note;
    else delete p.note;
  }
  p.scoreMilli = scoreValue(input.score);
  p.sungDate = date;
  p.titleCandidate = title || null;
  p.artistCandidate = artist || null;
  p.updatedAt = at;
  p.source = input.source || p.source;
  p.sourceHash = input.sourceHash ?? p.sourceHash;
  p.parserVersion = input.parserVersion ?? p.parserVersion;
  p.dateCandidate = date ? null : (input.dateCandidate ?? p.dateCandidate);
  p.scoreCandidate =
    p.scoreMilli !== null ? null : (input.scoreCandidate ?? p.scoreCandidate);
  p.songId = null;
  if (title && artist) {
    let s = data.songs.find((s) => s.normalizedKey === key(title, artist));
    if (!s) {
      s = {
        id: crypto.randomUUID(),
        title,
        artist,
        normalizedKey: key(title, artist),
      };
      data.songs.push(s);
    }
    if (input.category !== undefined) {
      if (input.category) s.category = input.category;
      else delete s.category;
    }
    p.songId = s.id;
  }
  const others = data.performances.filter((q) => q.id !== p.id),
    same = others.filter(
      (q) => q.songId === p.songId && q.sungDate === date && date && p.songId,
    );
  const changed = oldGroup !== JSON.stringify([p.songId, date]);
  if (!date || !p.songId) p.sameDayOrder = null;
  else if (changed || !existing) {
    if (!same.length) p.sameDayOrder = 1;
    else if (!existing && same.every((q) => q.sameDayOrder !== null))
      p.sameDayOrder =
        same.reduce((last, q) => Math.max(last, q.sameDayOrder), 0) + 1;
    else p.sameDayOrder = null;
  }
  if (keepSeparate) p.duplicateResolution = "keepSeparate";
  const rs = [];
  if (!title || !artist || !date || p.scoreMilli === null) rs.push("missing");
  if ((input.unknown || p.reviewReasons.includes("unknown")) && !acknowledged)
    rs.push("unknown");
  if (date > today()) rs.push("future");
  if (
    p.duplicateResolution !== "keepSeparate" &&
    others.some(
      (q) =>
        (p.sourceHash && q.sourceHash === p.sourceHash) ||
        (p.songId &&
          date &&
          p.scoreMilli !== null &&
          q.songId === p.songId &&
          q.sungDate === date &&
          q.scoreMilli === p.scoreMilli),
    )
  )
    rs.push("duplicate");
  if (p.songId && date && p.sameDayOrder === null) rs.push("order");
  p.reviewReasons = rs;
  p.status = rs.length ? "needsReview" : "confirmed";
  data.performances = others.concat(p);
  compact(data);
  return { data, record: p };
}
export function reorder(data, ids) {
  data = structuredClone(data);
  const ps = ids.map((id) => data.performances.find((p) => p.id === id));
  if (
    !ps.length ||
    ps.some(
      (p) =>
        !p ||
        !p.songId ||
        !p.sungDate ||
        p.songId !== ps[0].songId ||
        p.sungDate !== ps[0].sungDate,
    ) ||
    new Set(ids).size !== ids.length ||
    data.performances.filter(
      (p) => p.songId === ps[0].songId && p.sungDate === ps[0].sungDate,
    ).length !== ids.length
  )
    throw Error("順番の対象が変わりました。");
  ps.forEach((p, i) => {
    p.sameDayOrder = i + 1;
    p.reviewReasons = p.reviewReasons.filter((r) => r !== "order");
    p.status = p.reviewReasons.length ? "needsReview" : "confirmed";
    p.updatedAt = new Date().toISOString();
  });
  return data;
}
const uuid = (v) =>
  typeof v === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const textOrNull = (v) =>
  v === null || (typeof v === "string" && v.length <= 1000);
export function validateBackup(b) {
  const bad = () => {
    throw Error(
      "バックアップの形式・値・参照に問題があります。記録は変更していません。",
    );
  };
  if (
    !b ||
    b.format !== FORMAT ||
    b.schemaVersion !== 1 ||
    typeof b.exportedAt !== "string" ||
    !Number.isFinite(Date.parse(b.exportedAt)) ||
    !Array.isArray(b.songs) ||
    !Array.isArray(b.performances) ||
    b.songs.length > 100000 ||
    b.performances.length > 100000
  )
    bad();
  const ids = new Set(),
    keys = new Set(),
    addedOrders = new Set(),
    order = new Set();
  const songs = [];
  for (const s of b.songs) {
    if (
      !s ||
      !uuid(s.id) ||
      ids.has(s.id) ||
      typeof s.title !== "string" ||
      !s.title.trim() ||
      s.title.length > 1000 ||
      typeof s.artist !== "string" ||
      !s.artist.trim() ||
      s.artist.length > 1000 ||
      s.normalizedKey !== key(s.title, s.artist) ||
      keys.has(s.normalizedKey) ||
      (s.category !== undefined && !validCategory(s.category))
    )
      bad();
    ids.add(s.id);
    keys.add(s.normalizedKey);
    songs.push({
      id: s.id,
      title: s.title,
      artist: s.artist,
      normalizedKey: s.normalizedKey,
      ...(s.category === undefined ? {} : { category: s.category }),
    });
  }
  const songIds = new Set(ids),
    performances = [];
  for (const p of b.performances) {
    if (
      !p ||
      !uuid(p.id) ||
      ids.has(p.id) ||
      !(p.songId === null || songIds.has(p.songId)) ||
      !(
        p.sungDate === null ||
        (typeof p.sungDate === "string" && validDate(p.sungDate))
      ) ||
      !(
        p.scoreMilli === null ||
        (Number.isInteger(p.scoreMilli) &&
          p.scoreMilli >= 0 &&
          p.scoreMilli <= 100000)
      ) ||
      !(
        p.sameDayOrder === null ||
        (Number.isInteger(p.sameDayOrder) && p.sameDayOrder > 0)
      ) ||
      (p.addedOrder !== undefined &&
        (!Number.isSafeInteger(p.addedOrder) ||
          p.addedOrder < 1 ||
          addedOrders.has(p.addedOrder))) ||
      (p.keyShift !== undefined && !validKeyShift(p.keyShift)) ||
      (p.note !== undefined &&
        (typeof p.note !== "string" || p.note.length > 500)) ||
      !["confirmed", "needsReview"].includes(p.status) ||
      !Array.isArray(p.reviewReasons) ||
      new Set(p.reviewReasons).size !== p.reviewReasons.length ||
      p.reviewReasons.some((r) => !Object.hasOwn(reasons, r)) ||
      !["unreviewed", "keepSeparate"].includes(p.duplicateResolution) ||
      !["manual", "cameraEntry", "libraryEntry"].includes(p.source) ||
      !["createdAt", "updatedAt"].every(
        (k) => typeof p[k] === "string" && Number.isFinite(Date.parse(p[k])),
      ) ||
      ![
        "titleCandidate",
        "artistCandidate",
        "dateCandidate",
        "scoreCandidate",
        "parserVersion",
      ].every((k) => textOrNull(p[k])) ||
      !(
        p.sourceHash === null ||
        (typeof p.sourceHash === "string" &&
          /^[a-f0-9]{64}$/.test(p.sourceHash))
      )
    )
      bad();
    const missing =
      !p.songId ||
      !p.sungDate ||
      p.scoreMilli === null ||
      !p.titleCandidate ||
      !p.artistCandidate;
    if (missing && !p.reviewReasons.includes("missing")) bad();
    if (p.songId) {
      const song = songs.find((s) => s.id === p.songId);
      if (
        !p.titleCandidate ||
        !p.artistCandidate ||
        key(p.titleCandidate, p.artistCandidate) !== song.normalizedKey
      )
        bad();
    }
    if (
      p.songId &&
      p.sungDate &&
      p.sameDayOrder === null &&
      !p.reviewReasons.includes("order")
    )
      bad();
    if (
      p.status === "confirmed" &&
      (!p.songId ||
        !p.sungDate ||
        p.scoreMilli === null ||
        p.sameDayOrder === null ||
        p.reviewReasons.length)
    )
      bad();
    if (p.status === "needsReview" && !p.reviewReasons.length) bad();
    if (p.sameDayOrder !== null) {
      if (!p.songId || !p.sungDate) bad();
      const k = JSON.stringify([p.songId, p.sungDate, p.sameDayOrder]);
      if (order.has(k)) bad();
      order.add(k);
    }
    if (p.reviewReasons.includes("order") && p.sameDayOrder !== null) bad();
    if (p.addedOrder !== undefined) addedOrders.add(p.addedOrder);
    ids.add(p.id);
    performances.push(
      Object.fromEntries(
        [
          "id",
          "songId",
          "titleCandidate",
          "artistCandidate",
          "sungDate",
          "sameDayOrder",
          "dateCandidate",
          "scoreCandidate",
          "scoreMilli",
          "status",
          "reviewReasons",
          "createdAt",
          "updatedAt",
          "source",
          "duplicateResolution",
          "sourceHash",
          "parserVersion",
        ]
          .concat(
            ["addedOrder", "keyShift", "note"].filter(
              (k) => p[k] !== undefined,
            ),
          )
          .map((k) => [k, p[k]]),
      ),
    );
  }
  return { songs, performances: normalizeAddedOrder(performances) };
}
export const backup = (data) => ({
  format: FORMAT,
  schemaVersion: 1,
  exportedAt: new Date().toISOString(),
  songs: data.songs,
  performances: normalizeAddedOrder(data.performances),
});

// Rename the song as a whole, keeping every performance and its identity.
export function editSong(current, id, input) {
  const title = input.title.trim(),
    artist = input.artist.trim(),
    category = input.category;
  if (!title || !artist) throw Error("曲名とアーティストを入力してください。");
  if (title.length > 1000 || artist.length > 1000)
    throw Error("曲名とアーティストは1000文字以内で入力してください。");
  if (!validCategory(category)) throw Error("カテゴリを選び直してください。");
  const data = structuredClone(current),
    song = data.songs.find((s) => s.id === id);
  if (!song) throw Error("曲が見つかりません。曲一覧を開き直してください。");
  const normalizedKey = key(title, artist);
  if (data.songs.some((s) => s.id !== id && s.normalizedKey === normalizedKey))
    throw Error(
      "同じ曲名とアーティストの曲が登録されています。別の名前で保存してください。",
    );
  Object.assign(song, { title, artist, normalizedKey });
  if (category) song.category = category;
  else delete song.category;
  for (const record of data.performances.filter((p) => p.songId === id)) {
    record.titleCandidate = title;
    record.artistCandidate = artist;
    record.updatedAt = new Date().toISOString();
  }
  return data;
}
