import { storageMessage } from "./storage.js";
export class RecordConflictError extends Error {
  constructor() {
    super("別の画面で記録が変更されました。最新の内容を確認してください。");
    this.name = "RecordConflictError";
    this.code = "RECORD_CONFLICT";
  }
}
import { empty, normalizeAddedOrder } from "./domain.js";
let connection;
export function openDB() {
  if (connection) return Promise.resolve(connection);
  return new Promise((resolve, reject) => {
    const r = indexedDB.open("karaoke-score", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("state");
    r.onerror = () => reject(Error(storageMessage(r.error)));
    r.onblocked = () =>
      reject(Error("別の画面を閉じてから再試行してください。"));
    r.onsuccess = () => {
      connection = r.result;
      connection.onversionchange = () => {
        connection.close();
        connection = null;
      };
      resolve(connection);
    };
  });
}
export async function read() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction("state"),
      r = t.objectStore("state").get("current");
    t.oncomplete = () => {
      const state = r.result || { ...empty(), dataRevision: 0, settings: {} };
      resolve({
        ...state,
        performances: normalizeAddedOrder(state.performances),
      });
    };
    t.onabort = () => reject(t.error);
  });
}
export async function write(expected, data, settings = null) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    let error, next;
    const t = db.transaction("state", "readwrite"),
      s = t.objectStore("state"),
      r = s.get("current");
    r.onsuccess = () => {
      const old = r.result || { ...empty(), dataRevision: 0, settings: {} };
      if (old.dataRevision !== expected) {
        error = new RecordConflictError();
        t.abort();
        return;
      }
      next = {
        songs: data.songs,
        performances: normalizeAddedOrder(data.performances),
        dataRevision: old.dataRevision + (settings ? 0 : 1),
        settings: settings ? { ...old.settings, ...settings } : old.settings,
      };
      s.put(next, "current");
    };
    t.oncomplete = () => resolve(next);
    t.onabort = () => reject(error || Error(storageMessage(t.error)));
    t.onerror = () => {};
  });
}
