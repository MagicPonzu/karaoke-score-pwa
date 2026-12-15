import {
  backup,
  lastAddedOrder,
  normalizeAddedOrder,
  validateBackup,
} from "./domain.js";
import { compareAddedOrder } from "./preferences.js";

// Append locally selected records. Existing record IDs always keep the current edit.
export function mergeRecords(current, incoming) {
  const data = structuredClone({
    songs: current.songs,
    performances: current.performances,
  });
  data.performances = normalizeAddedOrder(
    data.performances,
    incoming.performances.length,
  );
  let addedOrder = lastAddedOrder(data.performances);
  const allIds = new Set(
    [...data.songs, ...data.performances].map((item) => item.id),
  );
  const songIds = new Map();
  const knownSongs = new Map(
    data.songs.map((song) => [song.normalizedKey, song]),
  );
  const currentRecords = new Set(data.performances.map((record) => record.id));
  let categoryUpdates = 0;
  for (const song of incoming.songs) {
    const match = knownSongs.get(song.normalizedKey);
    if (match) {
      if (!match.category && song.category) {
        match.category = song.category;
        categoryUpdates++;
      }
      songIds.set(song.id, match.id);
      continue;
    }
    if (allIds.has(song.id))
      throw Error(
        "曲の識別情報が既存の記録と重なっています。記録は変更していません。",
      );
    data.songs.push(structuredClone(song));
    knownSongs.set(song.normalizedKey, song);
    songIds.set(song.id, song.id);
    allIds.add(song.id);
  }
  const addedRecords = [],
    overlapGroups = new Set();
  const group = (record) =>
    record.songId && record.sungDate
      ? JSON.stringify([record.songId, record.sungDate])
      : null;
  let skipped = 0,
    duplicates = 0;
  const ordered = [...normalizeAddedOrder(incoming.performances)].sort((a, b) =>
    compareAddedOrder(b, a),
  );
  for (const record of ordered) {
    if (currentRecords.has(record.id)) {
      skipped++;
      continue;
    }
    if (allIds.has(record.id))
      throw Error(
        "記録の識別情報が曲と重なっています。記録は変更していません。",
      );
    const added = {
      ...structuredClone(record),
      addedOrder: ++addedOrder,
      songId: record.songId === null ? null : songIds.get(record.songId),
    };
    const overlapping = current.performances.filter(
      (old) => group(old) !== null && group(old) === group(added),
    );
    if (overlapping.length) overlapGroups.add(group(added));
    if (
      added.scoreMilli !== null &&
      overlapping.some((old) => old.scoreMilli === added.scoreMilli)
    ) {
      if (!added.reviewReasons.includes("duplicate"))
        added.reviewReasons.push("duplicate");
      added.duplicateResolution = "unreviewed";
      added.status = "needsReview";
      duplicates++;
    }
    addedRecords.push(added);
    data.performances.push(added);
    allIds.add(added.id);
  }
  for (const record of data.performances) {
    if (!overlapGroups.has(group(record))) continue;
    record.sameDayOrder = null;
    if (!record.reviewReasons.includes("order"))
      record.reviewReasons.push("order");
    record.status = "needsReview";
  }
  // An all-skipped import must not add unused song identities from an older file.
  const used = new Set(data.performances.map((record) => record.songId));
  const oldSongs = new Set(current.songs.map((song) => song.id));
  data.songs = data.songs.filter(
    (song) => oldSongs.has(song.id) || used.has(song.id),
  );
  validateBackup(backup(data));
  return {
    data,
    added: addedRecords.length,
    categoryUpdates,
    skipped,
    orderGroups: overlapGroups.size,
    duplicates,
  };
}

export async function attemptAppend(plan, { read, write }) {
  const current = await read();
  if (current.dataRevision !== plan.revision)
    return { status: "changed", current };
  if (!plan.added && !plan.categoryUpdates)
    return { status: "unchanged", state: current };
  try {
    return { status: "appended", state: await write(plan.revision, plan.data) };
  } catch (error) {
    if (error.code === "RECORD_CONFLICT")
      return { status: "changed", current: await read() };
    throw error;
  }
}
