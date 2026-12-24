import { startAutoUpdates } from "./auto-updates.js";
import { createAnalytics } from "./analytics.js";
import { MEASUREMENT_ID } from "./analytics-config.js";
import { scoreTrend } from "./score-trend.js";
import { mountDailyRecords } from "./daily-records-view.js";
import { captureSwipePage, mountPageSwipe } from "./page-swipe.js";
import {
  average,
  saveRecord,
  reorder,
  compact,
  backup,
  reasons,
  editSong,
  today,
} from "./domain.js";
import { read, write } from "./store.js";
import { recognize } from "./ocr.js";
import { mountCameraGuide } from "./camera.js";
import {
  el,
  button as actionButton,
  section,
  fold,
  mountFoldAnimation,
  scoreNode,
  compareSongRows,
  latestSinging,
  songIdentity,
  searchKey,
  lineIcon,
} from "./ui.js";
import { createUpdates, createReloadGuard } from "./updates.js";
import { mountUpdateControls } from "./updates-view.js";
import {
  mountStatistics,
  singingRateResult,
  rateSuggestions,
} from "./statistics-view.js";
import { singingRate, performanceFeedback } from "./statistics.js";
import {
  categoryLabel,
  categoryMatches,
  categoryFilterOptions,
  selectableCategories,
  selectableCategoryFilters,
} from "./categories.js";
import { recordInputErrors, entryDate } from "./form-fields.js";
import { readBackup, backupRequired, attemptRestore } from "./backups.js";
import { createBackupDownload } from "./backup-export.js";
import { mountStorageControls } from "./storage-view.js";
import {
  mountSongSuggestions,
  knownSongTitle,
  ocrSongCandidates,
  exactRegisteredSong,
  ocrNameObservations,
} from "./song-suggestions.js";
import { mergeRecords, attemptAppend } from "./record-import.js";
import { APP_VERSION, APP_BUILD } from "./version.js";
import {
  averageLabel,
  averageNote,
  compareAddedOrder,
  compareHistory,
  entryCategory,
} from "./preferences.js";
import { mountPreferences, usageGuide } from "./preferences-view.js";
const analytics = createAnalytics({
  measurementId: MEASUREMENT_ID,
  window,
  document,
});
const root = document.querySelector("#app"),
  notice = document.querySelector("#notice");
mountFoldAnimation(root);
let state,
  tab = "songs",
  dirty = false,
  busy = false,
  saving = false,
  controller = null,
  preview = null,
  ephemeralId = null,
  sort = "score",
  filter = "",
  categoryFilter = "all",
  singingCountFilter = { min: null, max: null },
  songOrigin = "songs",
  resultReturn = null,
  returnBackdrop = null,
  searchTerm = "",
  listOptionsOpen = false,
  lastExport = null,
  resultDraft = null,
  nameObservations = null,
  cameraSession = null;
const dataPreferences = { category: "all", query: "", sort: "count" };
const countBound = (value) =>
  Number.isSafeInteger(value) && value >= 0 ? value : null;
let dailyDate,
  dailyScroll = 0,
  dailyFocusId = null;
let dataScroll = 0,
  dataFocusId = null;
let noticeTimer;
const say = (m) => {
  clearTimeout(noticeTimer);
  notice.textContent = m;
  noticeTimer = setTimeout(() => {
    notice.textContent = "";
  }, 6000);
};
const button = (
  text,
  action,
  cls = "",
  onError = (error) => say(error.message),
) => actionButton(text, action, cls, onError);
const updates = createUpdates({ build: APP_BUILD });
let restorePayload = null,
  restoreRequest = 0;
let viewCleanup = null,
  listScroll = 0,
  listFocusId = null,
  editOrigin = null;
const format = (p) =>
  p.scoreMilli === null
    ? "点数未入力"
    : `${(p.scoreMilli / 1000).toFixed(3)}点`;
const label = (p) =>
  `${p.titleCandidate || "曲名未入力"} / ${p.artistCandidate || "アーティスト未入力"}`;
const explain = (p) => p.reviewReasons.map((r) => reasons[r]).join("・");
function release() {
  cameraSession?.abort();
  cameraSession = null;
  if (preview) URL.revokeObjectURL(preview);
  preview = null;
  ephemeralId = null;
  nameObservations = null;
}
async function leave() {
  if (saving) {
    say("保存中です。完了を待ってください。");
    return false;
  }
  if (busy) {
    if (!confirm("読み取りを中止しますか？ 未保存の内容は残りません。"))
      return false;
    controller?.abort();
    busy = false;
  }
  if (
    dirty &&
    !confirm(
      restorePayload
        ? "ファイルの取り込みを中止して別の画面へ移動しますか？"
        : "未保存の編集を破棄しますか？",
    )
  )
    return false;
  dirty = false;
  release();
  resultDraft = null;
  restorePayload = null;
  restoreRequest++;
  reloadGuard.check();
  return true;
}
function heading(text, { scroll = true, swipe = "", target = root } = {}) {
  const title = el("h1", text, { tabIndex: -1 });
  if (target !== root) {
    target.replaceChildren(title);
    return;
  }
  resetPageSwipe();
  root.dataset.swipe = swipe;
  document.body.toggleAttribute("data-page-swipe", !!swipe);
  viewCleanup?.();
  viewCleanup = null;
  root.replaceChildren(title);
  if (scroll) {
    window.scrollTo(0, 0);
    title.focus({ preventScroll: true });
  }
}
async function refresh() {
  state = await read();
  sort = ["score", "artist", "count", "recent", "oldest"].includes(
    state.settings?.sort,
  )
    ? state.settings.sort
    : "score";
  categoryFilter = categoryFilterOptions.some(
    ([value]) => value === state.settings?.categoryFilter,
  )
    ? state.settings.categoryFilter
    : "all";
  filter =
    typeof state.settings?.artistFilter === "string"
      ? state.settings.artistFilter
      : "";
  singingCountFilter = {
    min: countBound(state.settings?.singingCountFilter?.min),
    max: countBound(state.settings?.singingCountFilter?.max),
  };
}
async function commit(data) {
  saving = true;
  try {
    state = await write(state.dataRevision, data);
    dirty = false;
    renderNav();
  } finally {
    saving = false;
  }
}
async function settings(values) {
  saving = true;
  try {
    state = await write(state.dataRevision, state, values);
  } finally {
    saving = false;
  }
}
async function runSettingsAction(action) {
  const hadDraft = dirty;
  if (!(await leave())) return false;
  try {
    await action();
    return true;
  } catch (error) {
    dirty = hadDraft;
    throw error;
  }
}
async function navigate(next, beforeRender) {
  const screen = root.firstElementChild;
  if (!(await leave())) return false;
  notice.textContent = "";
  await refresh();
  if (beforeRender) {
    await beforeRender();
    if (screen !== root.firstElementChild) return false;
  }
  tab = next;
  songOrigin = next === "data" ? "data" : "songs";
  resultReturn = null;
  returnBackdrop = null;
  render();
  return true;
}
const navButtons = [...document.querySelectorAll("nav button[data-tab]")];
const tabs = navButtons.map((b) => b.dataset.tab);
function tabView(name) {
  return {
    songs,
    daily: dailyView,
    import: importView,
    data: dataView,
    review,
    settings: settingsView,
  }[name];
}
function previewTab(name, top) {
  const target = el("main");
  tabView(name)({ target });
  return captureSwipePage(target, top);
}
const { reset: resetPageSwipe, open: animatePageOpening } = mountPageSwipe(
  root,
  (direction) => {
    if (!direction) return null;
    const swipe = root.dataset.swipe;
    if (swipe === "detail" || swipe === "day-edit") {
      if (direction < 0) return null;
      const fromDaily = swipe === "day-edit";
      const origin = fromDaily
        ? "daily"
        : songOrigin === "data"
          ? "data"
          : "songs";
      return {
        stacked: true,
        preview: (top) => returnBackdrop ?? previewTab(origin, top),
        go: fromDaily ? returnFromDailyEdit : returnFromSong,
      };
    }
    if (swipe !== "tab") return null;
    const next = tabs[tabs.indexOf(tab) - direction];
    return next
      ? {
          preview: (top) => previewTab(next, top),
          go: (beforeRender) => navigate(next, beforeRender),
        }
      : null;
  },
  (error) => say(error.message),
);
function renderNav() {
  document.querySelectorAll("nav button").forEach((b) => {
    b.removeAttribute("aria-current");
    if (
      b.dataset.tab === tab ||
      (tab === "review" && b.dataset.tab === "settings")
    )
      b.setAttribute("aria-current", "page");
    if (b.dataset.tab === "review")
      b.textContent =
        `見直し ${state.performances.filter((p) => p.status === "needsReview").length || ""}`.trim();
  });
}
function render() {
  renderNav();
  tabView(tab)();
}
function backToSongs() {
  songs({ restore: true });
}
function openSong(id, origin = "songs") {
  returnBackdrop = captureSwipePage(root);
  songOrigin = origin;
  resultReturn = null;
  if (origin === "data") {
    dataScroll = window.scrollY;
    dataFocusId = id;
  }
  if (origin === "songs") {
    listScroll = window.scrollY;
    listFocusId = id;
  }
  details(id);
  animatePageOpening(returnBackdrop);
}
async function leaveForReturn(beforeRender) {
  const screen = root.firstElementChild;
  if (!(await leave())) return false;
  if (beforeRender) await beforeRender();
  return screen === root.firstElementChild;
}
async function returnFromSong(beforeRender) {
  if (!(await leaveForReturn(beforeRender))) return false;
  returnBackdrop = null;
  if (songOrigin === "data") dataView({ restore: true });
  else if (songOrigin === "result") resultReturn();
  else backToSongs();
  return true;
}
async function returnFromDailyEdit(beforeRender) {
  if (!(await leaveForReturn(beforeRender))) return false;
  showEditOrigin();
  return true;
}
async function changeListPreference(values) {
  try {
    await settings(values);
  } catch (error) {
    say(error.message);
  }
}
function showEditOrigin() {
  const origin = editOrigin;
  editOrigin = null;
  if (
    origin?.kind === "song" &&
    state.songs.some((song) => song.id === origin.id)
  )
    details(origin.id);
  else if (
    origin?.kind === "result" &&
    state.performances.some((p) => p.id === origin.id)
  )
    resultView(state.performances.find((p) => p.id === origin.id));
  else if (origin?.kind === "review") review();
  else if (origin?.kind === "import") importView();
  else if (origin?.kind === "day") {
    returnBackdrop = null;
    dailyView({ restore: true });
  } else backToSongs();
}

for (const b of navButtons)
  b.onclick = () => navigate(b.dataset.tab).catch((e) => say(e.message));
function songs({ restore = false, target = root } = {}) {
  if (target === root) {
    tab = "songs";
    renderNav();
  }
  heading("曲一覧", { scroll: !restore, swipe: "tab", target });
  const search = el("input", null, {
    type: "search",
    placeholder: "曲・アーティストを検索",
    value: searchTerm,
    className: "song-search",
  });
  search.setAttribute("aria-label", "曲・アーティストを検索");
  const categorySelect = el("select", null, { id: "category-filter" });
  for (const [value, label] of selectableCategoryFilters(
    state.settings,
    state.songs,
    categoryFilter,
  ))
    categorySelect.append(el("option", label, { value }));
  categorySelect.value = categoryFilter;
  categorySelect.onchange = () => {
    categoryFilter = categorySelect.value;
    paint();
    changeListPreference({ categoryFilter });
  };
  const controls = fold("並び替え・絞り込み");
  controls.open = !!filter || listOptionsOpen;
  if (target === root)
    controls.ontoggle = () => {
      listOptionsOpen = controls.open;
    };
  const sortSelect = el("select", null, { id: "sort" });
  for (const [value, title] of [
    ["score", "点数順"],
    ["count", "歌唱回数が多い順"],
    ["recent", "最近歌った順"],
    ["oldest", "昔に歌った順"],
    ["artist", "アーティスト順"],
  ])
    sortSelect.append(el("option", title, { value }));
  sortSelect.value = sort;
  sortSelect.onchange = () => {
    sort = sortSelect.value;
    paint();
    changeListPreference({ sort });
  };
  const select = el("select", null, { id: "artist-filter" });
  select.append(el("option", "すべて", { value: "" }));
  const artists = [...new Set(state.songs.map((song) => song.artist))].sort(
    (a, b) => a.localeCompare(b, "ja"),
  );
  if (filter && !artists.includes(filter)) artists.push(filter);
  for (const artist of artists)
    select.append(el("option", artist, { value: artist }));
  select.value = filter;
  select.onchange = () => {
    filter = select.value;
    paint();
    changeListPreference({ artistFilter: filter });
  };
  const countLabel = el("span", "歌唱回数", { id: "singing-count-label" });
  const countRange = el("div", null, { className: "singing-count-range" });
  countRange.setAttribute("role", "group");
  countRange.setAttribute("aria-labelledby", countLabel.id);
  const countInputs = ["min", "max"].map((bound, index) => {
    const label = index === 0 ? "下限" : "上限";
    const input = el("input", null, {
      type: "number",
      inputMode: "numeric",
      min: "0",
      step: "1",
      placeholder: label,
      value: singingCountFilter[bound] ?? "",
    });
    input.setAttribute("aria-label", `歌唱回数の${label}`);
    input.oninput = () => {
      const value = countBound(input.valueAsNumber);
      if (input.validity.badInput || (input.value !== "" && value === null))
        return;
      singingCountFilter = { ...singingCountFilter, [bound]: value };
      paint();
    };
    input.onchange = () => {
      input.value = singingCountFilter[bound] ?? "";
      changeListPreference({ singingCountFilter });
    };
    return input;
  });
  const rangeSeparator = el("span", "〜");
  rangeSeparator.setAttribute("aria-hidden", "true");
  countRange.append(countInputs[0], rangeSeparator, countInputs[1]);
  const fields = el("div", null, { className: "filter-fields" });
  const sortLabel = el("label", "並び順", { htmlFor: "sort" }),
    artistLabel = el("label", "アーティスト", { htmlFor: "artist-filter" });
  fields.append(
    sortLabel,
    sortSelect,
    artistLabel,
    select,
    el("label", "カテゴリ", { htmlFor: categorySelect.id }),
    categorySelect,
    countLabel,
    countRange,
  );
  controls.append(fields);
  const filterSummary = el("small", null, { className: "list-filter-summary" });
  controls.firstElementChild.append(filterSummary);
  const list = el("div", null, { className: "song-list" });
  const recordsBySong = new Map();
  for (const record of state.performances) {
    if (!recordsBySong.has(record.songId)) recordsBySong.set(record.songId, []);
    recordsBySong.get(record.songId).push(record);
  }
  const summaries = state.songs.map((song) => {
    const records = recordsBySong.get(song.id) || [];
    return {
      ...song,
      ps: records,
      avg: average(records, state.settings),
      lastSinging: latestSinging(records),
      queryKey: searchKey(song.title + " " + song.artist),
    };
  });
  const paint = () => {
    list.replaceChildren();
    const query = searchKey(searchTerm);
    const { min, max } = singingCountFilter;
    const items = summaries
      .filter(
        (song) =>
          categoryMatches(song, categoryFilter) &&
          (!filter || song.artist === filter) &&
          (min === null || song.ps.length >= min) &&
          (max === null || song.ps.length <= max) &&
          song.queryKey.includes(query),
      )
      .sort((a, b) => compareSongRows(a, b, sort));
    filterSummary.textContent =
      filter || categoryFilter !== "all" || min !== null || max !== null
        ? "絞り込み中"
        : "";
    filterSummary.hidden = !filterSummary.textContent;
    for (const song of items) {
      const row = button("", () => openSong(song.id), "song");
      row.dataset.songId = song.id;
      const values = el("span", null, { className: "song-values" });
      values.append(
        scoreNode(song.avg),
        el("small", `${song.ps.length}回`, {
          className: "song-count",
        }),
      );
      row.append(songIdentity(song, { showCategory: true }), values);
      list.append(row);
    }
    if (!items.length)
      list.append(
        el(
          "p",
          state.songs.length
            ? "該当する曲がありません。"
            : "まだ記録がありません。",
          { className: "empty" },
        ),
        state.songs.length
          ? button("条件を解除", async () => {
              search.value = searchTerm = "";
              select.value = filter = "";
              categorySelect.value = categoryFilter = "all";
              for (const input of countInputs) input.value = "";
              singingCountFilter = { min: null, max: null };
              paint();
              search.focus({ preventScroll: true });
              await changeListPreference({
                artistFilter: "",
                categoryFilter: "all",
                singingCountFilter,
              });
            })
          : button("記録を追加", () => navigate("import"), "primary"),
      );
  };
  search.oninput = () => {
    searchTerm = search.value;
    paint();
  };
  search.hidden = controls.hidden = !state.songs.length;
  target.append(search, controls, list);
  paint();
  if (restore)
    requestAnimationFrame(() => {
      root
        .querySelector('[data-song-id="' + listFocusId + '"]')
        ?.focus({ preventScroll: true });
      window.scrollTo(0, listScroll);
    });
}

function dailyView({ restore = false, target = root } = {}) {
  heading("日付別の記録", { scroll: !restore, swipe: "tab", target });
  mountDailyRecords(target, state, {
    selectedDate: dailyDate,
    onSelect: (date) => {
      if (target === root) dailyDate = date;
    },
    onRecord: (id) => {
      returnBackdrop = captureSwipePage(root);
      dailyScroll = window.scrollY;
      dailyFocusId = id;
      edit(id, { kind: "day", id });
      animatePageOpening(returnBackdrop);
    },
    onAdd: () => navigate("import").catch((error) => say(error.message)),
  });
  if (restore)
    requestAnimationFrame(() => {
      if (tab !== "daily") return;
      const row = Array.from(
        root.querySelectorAll("[data-day-record-id]"),
      ).find((row) => row.dataset.dayRecordId === dailyFocusId);
      (
        row ??
        root.querySelector("#record-day") ??
        root.firstElementChild
      )?.focus({ preventScroll: true });
      window.scrollTo(0, dailyScroll);
    });
}

function dataView({ restore = false, target = root } = {}) {
  heading("データ", { scroll: !restore, swipe: "tab", target });
  mountStatistics(target, state, {
    preferences:
      target === root ? dataPreferences : structuredClone(dataPreferences),
    onScoreBinWidthChange: (scoreBinWidth) => settings({ scoreBinWidth }),
    onError: (error) => say(error.message),
    onSong: (id) => openSong(id, "data"),
    onReview: () => navigate("review").catch((error) => say(error.message)),
    onAdd: () => navigate("import").catch((error) => say(error.message)),
  });
  if (restore)
    requestAnimationFrame(() => {
      root
        .querySelector(`[data-song-data-id="${dataFocusId}"]`)
        ?.focus({ preventScroll: true });
      window.scrollTo(0, dataScroll);
    });
}

function recordScoreLine(prefix, record) {
  const line = el("p", prefix);
  line.append(
    scoreNode(
      record.scoreMilli === null ? null : record.scoreMilli / 1000,
      "score-inline",
    ),
    document.createTextNode("点"),
  );
  return line;
}

function keyLabel(shift) {
  if (shift === 0) return "原キー";
  return "キー " + (shift > 0 ? "+" + shift : String(shift).replace("-", "−"));
}

function hasSingingMemo(record) {
  return !!record && (record.keyShift !== undefined || !!record.note);
}

function singingMemo(record) {
  const memo = el("div", null, { className: "singing-memo" });
  if (record.keyShift !== undefined)
    memo.append(el("strong", keyLabel(record.keyShift)));
  if (record.note) memo.append(el("p", record.note));
  return memo;
}

function feedbackLabel(feedback) {
  if (feedback.kind === "first") return "初記録";
  const delta = feedback.difference;
  const amount = (Math.abs(delta) / 1000).toFixed(3);
  if (feedback.kind === "best")
    return delta === 0 ? "自己ベストタイ" : "自己ベスト +" + amount;
  if (!delta) return "前回と同点";
  return "前回比 " + (delta > 0 ? "+" : "−") + amount;
}

function details(id) {
  if (songOrigin !== "result") tab = songOrigin;
  renderNav();
  const song = state.songs.find((song) => song.id === id);
  if (!song) return render();
  heading(song.title, { swipe: "detail" });
  const back = button(
    songOrigin === "data"
      ? "‹ データ"
      : songOrigin === "result"
        ? "‹ 保存完了"
        : "‹ 曲一覧",
    returnFromSong,
    "text-button back-button",
  );
  root.prepend(back);
  root.append(el("p", song.artist, { className: "song-artist" }));
  const records = state.performances
    .filter((p) => p.songId === id)
    .sort(compareHistory);
  const averageBox = section(
    el("h2", averageLabel(state.settings)),
    scoreNode(average(records, state.settings)),
  );
  averageBox.className = "song-average";
  const note = averageNote(state.settings);
  if (note) averageBox.append(el("small", note, { className: "average-note" }));
  root.append(averageBox);
  const latestMemo = records.find(hasSingingMemo);
  if (latestMemo)
    root.append(
      section(
        el("h2", "最近の歌唱メモ"),
        el("small", latestMemo.sungDate?.replaceAll("-", "/") || "日付なし", {
          className: "muted",
        }),
        singingMemo(latestMemo),
      ),
    );
  root.append(scoreTrend(records));
  const title = el("h2", `歌唱記録 ${records.length}回`, {
    className: "history-heading",
  });
  root.append(title);
  const history = el("div", null, { className: "history-list" });
  for (const p of records) {
    const row = el("div", null, { className: "history-row" });
    const date = el(
      "span",
      p.sungDate ? p.sungDate.replaceAll("-", "/") : "日付なし",
      { className: "history-date" },
    );
    const points = scoreNode(
      p.scoreMilli === null ? null : p.scoreMilli / 1000,
      "history-score",
    );
    const editButton = button(
      "編集",
      () => edit(p.id, { kind: "song", id }),
      "edit-button",
    );
    editButton.setAttribute(
      "aria-label",
      `${p.sungDate || "日付なし"} ${format(p)}を編集`,
    );
    if (p.reviewReasons.length)
      date.append(el("small", "確認待ち", { className: "review-tag" }));
    row.append(date, points, editButton);
    if (hasSingingMemo(p)) row.append(singingMemo(p));
    history.append(row);
  }
  root.append(history);
  const options = fold("曲の設定");
  const form = el("form", null, { noValidate: true });
  const name = el("input", null, {
    id: "song-title",
    value: song.title,
    maxLength: 1000,
  });
  const artist = el("input", null, {
    id: "song-artist",
    value: song.artist,
    maxLength: 1000,
  });
  const category = el("select", null, { id: "song-category" });
  for (const [value, title] of selectableCategories(state.settings, [
    song.category || "",
  ]))
    category.append(el("option", title, { value }));
  category.value = song.category || "";
  const error = el("p", "", { className: "error", role: "alert" });
  const submit = el("button", "曲情報を保存", {
    type: "submit",
    className: "primary",
  });
  form.append(
    el("label", "曲名", { htmlFor: name.id }),
    name,
    el("label", "アーティスト", { htmlFor: artist.id }),
    artist,
    el("label", "カテゴリ", { htmlFor: category.id }),
    category,
    error,
    submit,
  );
  form.oninput = () => {
    dirty = true;
  };
  form.onchange = () => {
    dirty = true;
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    submit.disabled = true;
    try {
      await commit(
        editSong(state, id, {
          title: name.value,
          artist: artist.value,
          category: category.value,
        }),
      );
      say("曲情報を保存しました。");
      details(id);
    } catch (e) {
      error.textContent = e.message;
    } finally {
      submit.disabled = false;
    }
  };
  options.append(form);
  const dates = [
    ...new Set(records.map((p) => p.sungDate).filter(Boolean)),
  ].filter((date) => records.filter((p) => p.sungDate === date).length > 1);
  for (const date of dates)
    options.append(
      button(
        date.replaceAll("-", "/") + " の順番",
        async () => {
          if (await leave()) orderView(id, date);
        },
        "text-button",
      ),
    );
  root.append(options);
}

function review() {
  heading("記録の見直し");
  const ps = state.performances
    .filter((p) => p.status === "needsReview")
    .sort(compareAddedOrder);
  if (!ps.length) root.append(el("p", "要確認の記録はありません。"));
  for (const p of ps)
    root.append(
      section(
        el("h2", label(p)),
        recordScoreLine(`${p.sungDate || "日付不明"} / `, p),
        el("p", explain(p)),
        button("確認・修正する", () => edit(p.id, { kind: "review" })),
      ),
    );
}
function importView({ target = root } = {}) {
  edit(null, { kind: "import" }, null, null, { swipe: "tab", target });
  const form = target.querySelector("form");
  form.prepend(el("h2", "手入力"));
  form.classList.add("manual-entry");
  const options = section(el("h2", "写真から記録"));
  options.className = "photo-entry";
  const photoActions = el("div", null, { className: "photo-actions" });
  const guided = button(
    "枠に合わせて撮影",
    async () => {
      if (await leave()) cameraGuideView();
    },
    "primary",
  );
  guided.prepend(lineIcon("M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 9h8v6H8z"));
  photoActions.append(guided);
  for (const [text, source, icon] of [
    [
      "カメラで撮影",
      "cameraEntry",
      "M3 7h4l2-3h6l2 3h4v13H3z M15 13a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
    ],
    [
      "写真を選択",
      "libraryEntry",
      "M3 5h18v14H3z M3 16l5-5 4 4 3-3 6 6 M17 9h.01",
    ],
  ]) {
    const input = el("input", null, {
      type: "file",
      accept: "image/*",
      hidden: true,
    });
    if (source === "cameraEntry") input.setAttribute("capture", "environment");
    input.onchange = () => {
      if (input.files[0]) {
        const file = input.files[0];
        const captureDate = source === "cameraEntry" ? today() : "";
        leave()
          .then((ok) => ok && runOCR(file, source, captureDate))
          .catch((error) => say(error.message));
      }
    };
    const control = button(text, () => input.click());
    control.prepend(lineIcon(icon));
    photoActions.append(control, input);
  }
  const feedback = el("p", "", {
    className: "muted",
    role: "status",
    hidden: true,
  });
  const setup = button(
    "写真読み取りを準備",
    async () => {
      const state = await prepare();
      if (!state.ready) {
        feedback.textContent =
          "準備できませんでした。通信を確認して再試行してください。";
        feedback.hidden = false;
      }
    },
    "primary",
  );
  options.append(photoActions, setup, feedback);
  form.before(options);
  const showReady = (next) => {
    const setupFocused = document.activeElement === setup;
    photoActions.hidden = !next.ready;
    setup.hidden = next.ready || !next.supported;
    setup.textContent = next.preparing ? "準備中…" : "写真読み取りを準備";
    setup.disabled = next.preparing;
    if (next.ready) {
      feedback.hidden = true;
      if (setupFocused) guided.focus({ preventScroll: true });
    } else if (!next.supported) {
      feedback.textContent = "このブラウザーでは手入力を使ってください。";
      feedback.hidden = false;
    }
  };
  if (target === root) viewCleanup = updates.subscribe(showReady);
  else showReady(updates.state);
}

function cameraGuideView() {
  release();
  heading("ガイド付き撮影");
  cameraSession = new AbortController();
  mountCameraGuide(root, {
    signal: cameraSession.signal,
    onCapture: (file, captureDate) => runOCR(file, "cameraEntry", captureDate),
    onCancel: (message) => {
      release();
      say(message);
      importView();
    },
  });
}
async function runOCR(file, source, captureDate = "") {
  if (busy) return;
  release();
  say("");
  busy = true;
  controller = new AbortController();
  const signal = controller.signal;
  let decoded = false;
  heading("写真の読み取り");
  const status = el("p", "画像を準備中");
  const counter = el("p", "0秒");
  root.append(
    status,
    counter,
    button("読み取りを中止", async () => {
      if (await leave()) render();
    }),
  );
  const start = Date.now();
  const timer = setInterval(
    () =>
      (counter.textContent = `${Math.floor((Date.now() - start) / 1000)}秒`),
    1000,
  );
  try {
    preview = URL.createObjectURL(file);
    if (signal.aborted) return;
    const values = await recognize(
      file,
      signal,
      (m) => {
        status.textContent = /[一-龥]/.test(m)
          ? m
          : m.includes("recogniz")
            ? "文字を読み取り中"
            : "文字読み取りの準備中";
      },
      () => (decoded = true),
      { captureDate },
    );
    if (signal.aborted) return;
    nameObservations = ocrNameObservations(values);
    const known = exactRegisteredSong(state.songs, values.title, values.artist);
    if (known) {
      values.title = known.title;
      values.artist = known.artist;
    }
    resultDraft = { ...values, source };
    busy = false;
    dirty = true;
    edit(null, { kind: "import" }, null, resultDraft);
  } catch (e) {
    if (signal.aborted) return;
    busy = false;
    if (!decoded) {
      release();
      say("画像を開けませんでした。JPEGなど別の形式で選び直してください。");
      render();
    } else {
      heading("写真の読み取りエラー");
      root.append(
        el(
          "p",
          "文字読み取りを開始できませんでした。準備を再試行するか手入力を使ってください。",
        ),
        button("手入力へ", () => edit(null)),
      );
    }
  } finally {
    clearInterval(timer);
    if (!signal.aborted) busy = false;
  }
}
function showPhoto() {
  if (preview) {
    root.append(
      el("p", "この画面を離れると写真は表示できなくなります。"),
      el("img", null, {
        src: preview,
        alt: "取り込んだ写真との一時比較",
        className: "preview",
      }),
    );
  }
}
function resultView(
  p,
  {
    previousRate,
    newRecord = false,
    elapsed,
    timedOut,
    unsupported = false,
    layout = "",
  } = {},
) {
  heading("保存完了");
  const openResultSong = async (id) => {
    if (!(await leave())) return;
    const scroll = window.scrollY;
    returnBackdrop = captureSwipePage(root);
    returnBackdrop.content
      .querySelectorAll("img.preview")
      .forEach((image) => image.remove());
    songOrigin = "result";
    resultReturn = () => {
      resultView(p, { newRecord, elapsed, timedOut, unsupported, layout });
      window.scrollTo(0, scroll);
    };
    details(id);
    animatePageOpening(returnBackdrop);
  };
  const card = section(
    el("h2", p.titleCandidate || "曲名なし"),
    el("p", p.artistCandidate || "アーティストなし", { className: "muted" }),
    scoreNode(
      p.scoreMilli === null ? null : p.scoreMilli / 1000,
      "result-score",
    ),
    el("p", p.sungDate?.replaceAll("-", "/") || "日付なし", {
      className: "muted",
    }),
  );
  const song = state.songs.find((song) => song.id === p.songId);
  if (song && preview) {
    const category = el("select", null, { id: "result-category" });
    for (const [value, label] of selectableCategories(state.settings, [
      song.category || "",
    ]))
      category.append(el("option", label, { value }));
    category.value = song.category || "";
    const savedCategory = el("p", "", { role: "status", className: "muted" });
    const saveCategory = button("カテゴリを保存", async () => {
      try {
        const current = state.songs.find((item) => item.id === p.songId);
        await commit(
          editSong(state, current.id, {
            title: current.title,
            artist: current.artist,
            category: category.value,
          }),
        );
        dirty = false;
        savedCategory.textContent = "カテゴリを保存しました。";
      } catch (error) {
        savedCategory.textContent = error.message;
      }
    });
    category.onchange = () => {
      dirty = true;
      savedCategory.textContent = "";
    };
    card.append(
      el("label", "カテゴリ", { htmlFor: category.id }),
      category,
      saveCategory,
      savedCategory,
    );
  } else if (song)
    card.append(
      el("small", categoryLabel(song.category), {
        className: "category category-" + (song.category || "none"),
      }),
    );
  if (newRecord) {
    const feedback = performanceFeedback(p, state.performances);
    if (feedback)
      card.append(
        el("strong", feedbackLabel(feedback), { className: "record-feedback" }),
      );
  }
  if (hasSingingMemo(p)) card.append(singingMemo(p));
  root.append(card);
  if (p.reviewReasons.length)
    root.append(el("p", explain(p), { className: "error" }));
  if (timedOut)
    root.append(
      el("p", "10秒で読み取りを終了しました。読めた項目は残しています。", {
        className: "muted",
      }),
    );
  if (unsupported)
    root.append(
      el("p", "写真と見比べて修正してください。", { className: "muted" }),
    );
  if (preview) {
    const priorSongIds = new Set(
      state.performances
        .filter((record) => record.id !== p.id)
        .map((record) => record.songId),
    );
    const candidates = ocrSongCandidates(
      state.songs.filter((song) => priorSongIds.has(song.id)),
      p.titleCandidate || "",
      p.artistCandidate || "",
      3,
      nameObservations,
    ).filter(
      (song) =>
        song.title !== p.titleCandidate || song.artist !== p.artistCandidate,
    );
    if (candidates.length) {
      const choices = section(
        el("h2", "登録済みの曲の候補"),
        el("p", "近い曲が見つかりました。候補を選ぶと編集画面に入力します。"),
      );
      for (const song of candidates)
        choices.append(
          button(`${song.title} / ${song.artist}`, () => {
            if (saving) return;
            if (
              dirty &&
              !confirm("未保存のカテゴリ変更を破棄して編集しますか？")
            )
              return;
            dirty = false;
            edit(p.id, { kind: "result", id: p.id }, song);
          }),
        );
      root.append(choices);
    }
  }
  if (preview) {
    showPhoto();
    if (elapsed) {
      const info = fold("読み取りの詳細");
      info.append(
        el(
          "p",
          `${(elapsed / 1000).toFixed(1)}秒${timedOut ? "・時間切れ" : ""}${layout ? "・" + layout : ""}`,
        ),
      );
      root.append(info);
    }
  }
  const actions = el("div", null, { className: "actions" });
  actions.append(
    button(
      "続けて記録",
      async () => {
        await navigate("import");
      },
      "primary",
    ),
    button("編集", () => {
      if (saving) return;
      if (dirty && !confirm("未保存のカテゴリ変更を破棄して編集しますか？"))
        return;
      dirty = false;
      edit(p.id, { kind: "result", id: p.id });
    }),
  );
  if (p.songId)
    actions.append(
      button("履歴を見る", () => openResultSong(p.songId), "text-button"),
    );
  if (p.sungDate)
    actions.append(
      button(
        "この日の記録",
        async () => {
          if (!(await leave())) return;
          dailyDate = p.sungDate;
          tab = "daily";
          songOrigin = "songs";
          render();
        },
        "text-button",
      ),
    );
  root.append(actions);
  const rate = singingRate(state.songs, state.performances, {
    settings: state.settings,
    suggestions: true,
  });
  const rating = singingRateResult(rate, previousRate);
  const candidates = rateSuggestions(rate, openResultSong);
  if (candidates) rating.append(candidates);
  root.append(rating);
}

function edit(
  id,
  origin = null,
  suggestedSong = null,
  draft = null,
  { target = root, swipe } = {},
) {
  if (target === root) editOrigin = origin || editOrigin || { kind: tab };
  const p = draft
    ? saveRecord(draft, state).record
    : state.performances.find((p) => p.id === id);
  const fromDaily =
    target === root && editOrigin?.kind === "day" && p && !draft;
  heading(draft ? "読み取り内容の確認" : p ? "記録の編集" : "記録の追加", {
    target,
    swipe: fromDaily ? "day-edit" : swipe,
  });
  if (suggestedSong) {
    dirty = true;
    target.append(
      el(
        "p",
        "登録済みの曲を入力しました。点数と日付も確認して保存してください。",
      ),
    );
  }
  if (target === root && !draft && id !== ephemeralId) release();
  const form = el("form", null, { noValidate: true });
  const fields = {},
    fieldErrors = {};
  const errors = el("p", "", { className: "error", role: "alert" });
  const isNewRecord = !p || !!draft;
  const titleField = [
    "title",
    "曲名",
    suggestedSong?.title ?? p?.titleCandidate ?? "",
    "text",
  ];
  const artistField = [
    "artist",
    "アーティスト",
    suggestedSong?.artist ?? p?.artistCandidate ?? "",
    "text",
  ];
  for (const [name, title, value, type] of [
    ["date", "歌った日付", entryDate(p), "date"],
    ...(isNewRecord ? [artistField, titleField] : [titleField, artistField]),
    [
      "score",
      "点数",
      p?.scoreMilli === null || !p ? "" : String(p.scoreMilli / 1000),
      "text",
    ],
  ]) {
    const input = el("input", null, {
      id: name,
      name,
      type,
      value,
      maxLength: 1000,
    });
    if (name === "score") {
      input.inputMode = "decimal";
      input.placeholder = "例：85.123";
    }
    input.oninput = () => (dirty = true);
    fields[name] = input;
    const message = el("p", "", {
      id: name + "-error",
      className: "error field-error",
      hidden: true,
    });
    input.setAttribute("aria-describedby", message.id);
    fieldErrors[name] = message;
    form.append(el("label", title, { htmlFor: name }), input, message);
  }
  const category = el("select", null, {
    id: "record-category",
    name: "category",
  });
  const existingSong = state.songs.find(
    (song) => song.id === (suggestedSong?.id || p?.songId),
  );
  const paintCategory = (value) => {
    category.replaceChildren();
    for (const [key, label] of selectableCategories(state.settings, [value]))
      category.append(el("option", label, { value: key }));
    category.value = value;
  };
  paintCategory(entryCategory(state.settings, p, existingSong));
  fields.category = category;
  const categoryError = el("p", "", {
    id: "record-category-error",
    className: "error field-error",
    hidden: true,
  });
  category.setAttribute("aria-describedby", categoryError.id);
  fieldErrors.category = categoryError;
  form.append(
    el("label", "カテゴリ", { htmlFor: category.id }),
    category,
    categoryError,
  );
  let categorySongId = existingSong?.id || null;
  const syncCategory = () => {
    const title = knownSongTitle(
      state.songs,
      fields.title.value.trim(),
      fields.artist.value.trim(),
    );
    const song = state.songs.find(
      (song) =>
        song.title === title && song.artist === fields.artist.value.trim(),
    );
    if ((song?.id || null) !== categorySongId) {
      if (song || categorySongId)
        paintCategory(entryCategory(state.settings, p, song));
      categorySongId = song?.id || null;
    }
  };
  mountSongSuggestions({
    title: fields.title,
    artist: fields.artist,
    songs: state.songs,
    performances: isNewRecord ? state.performances : undefined,
    onChange: () => {
      dirty = true;
      syncCategory();
    },
  });
  for (const input of [fields.title, fields.artist]) {
    input.addEventListener("input", (event) => {
      if (!event.isComposing) syncCategory();
    });
    input.addEventListener("compositionend", syncCategory);
  }
  if (p?.dateCandidate)
    form.append(
      el("p", `写真の表示：${p.dateCandidate}（年を補ってください）`),
    );
  if (p?.reviewReasons.length) form.append(el("p", explain(p)));
  const keep = el("input", null, { type: "checkbox", id: "keep" });
  if (p?.reviewReasons.includes("duplicate")) {
    form.append(el("h2", "既存の記録の確認"));
    state.performances
      .filter(
        (q) =>
          q.id !== id &&
          ((q.sourceHash && q.sourceHash === p.sourceHash) ||
            (q.songId === p.songId &&
              q.sungDate === p.sungDate &&
              q.scoreMilli === p.scoreMilli)),
      )
      .forEach((q) =>
        form.append(
          recordScoreLine(`${label(q)} / ${q.sungDate || "日付不明"} / `, q),
        ),
      );
    const l = el("label", null);
    l.append(keep, document.createTextNode("別の歌唱として残す"));
    form.append(l);
  }
  form.addEventListener("change", () => (dirty = true));
  const submit = el(
    "button",
    draft ? "登録" : p ? "修正を保存" : "記録を保存",
    {
      type: "submit",
      className: "primary",
    },
  );
  if (draft) {
    const candidates = ocrSongCandidates(
      state.songs,
      draft.title || "",
      draft.artist || "",
      3,
      nameObservations,
    );
    if (candidates.length) {
      const choices = section(el("h2", "登録済みの曲の候補"));
      for (const song of candidates)
        choices.append(
          button(song.title + " / " + song.artist, () => {
            fields.title.value = song.title;
            fields.artist.value = song.artist;
            syncCategory();
            dirty = true;
          }),
        );
      form.append(choices);
    }
    if (draft.timedOut)
      form.append(
        el("p", "10秒で読み取りを終了しました。読めた項目は残しています。", {
          className: "muted",
        }),
      );
    if (preview)
      form.append(
        el("img", null, {
          src: preview,
          alt: "取り込んだ写真",
          className: "preview",
        }),
      );
  } else if (target === root) showPhoto();
  const memoFields = fold("キー・歌唱メモ");
  memoFields.open = hasSingingMemo(p);
  const shift = el("select", null, { id: "record-key-shift" });
  shift.append(el("option", "—", { value: "" }));
  for (let key = -12; key <= 12; key++) {
    const value = String(key);
    const label = key > 0 ? "+" + value : value.replace("-", "−");
    shift.append(el("option", label, { value }));
  }
  shift.value = String(p?.keyShift ?? "");
  const singingNote = el("textarea", null, {
    id: "record-note",
    className: "record-note",
    maxLength: 500,
    rows: 2,
    placeholder: "例：原キーだとサビの高音が出しづらい",
  });
  singingNote.value = p?.note ?? "";
  shift.onchange = singingNote.oninput = () => {
    dirty = true;
  };
  memoFields.append(
    el("label", "キー", { htmlFor: shift.id }),
    shift,
    el("label", "歌唱メモ", { htmlFor: singingNote.id }),
    singingNote,
  );
  form.append(memoFields);
  const cancel = button("キャンセル", async () => {
    if (fromDaily) return returnFromDailyEdit();
    if (saving) return;
    if (draft) {
      dirty = false;
      if (await leave()) showEditOrigin();
      return;
    }
    if (dirty && !confirm("未保存の編集を破棄しますか？")) return;
    dirty = false;
    if (editOrigin?.kind === "result" && preview && id === ephemeralId) {
      resultView(p);
      return;
    }
    if (await leave()) showEditOrigin();
  });
  const actions = el("div", null, { className: "actions" });
  actions.append(cancel, submit);
  form.append(errors, actions);
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (saving || submit.disabled) return;
    submit.disabled = true;
    try {
      const input = Object.fromEntries(
        Object.entries(fields).map(([k, v]) => [k, v.value]),
      );
      input.keyShift = shift.value;
      input.note = singingNote.value;
      input.title = knownSongTitle(state.songs, input.title, input.artist);
      fields.title.value = input.title;
      const invalid = recordInputErrors(input, fields.date.validity.badInput);
      for (const name of Object.keys(fields)) {
        fieldErrors[name].textContent = invalid[name] || "";
        fieldErrors[name].hidden = !invalid[name];
        if (invalid[name]) fields[name].setAttribute("aria-invalid", "true");
        else fields[name].removeAttribute("aria-invalid");
      }
      if (Object.keys(invalid).length) {
        errors.textContent = "入力内容を確認してください。";
        const first = fields[Object.keys(invalid)[0]];
        first.focus();
        first.scrollIntoView({ block: "center" });
        return;
      }
      errors.textContent = "";
      const moved =
        !draft &&
        p &&
        p.songId &&
        (input.title !== p.titleCandidate ||
          input.artist !== p.artistCandidate);
      if (
        moved &&
        !confirm("この記録が別の曲に移動する可能性があります。保存しますか？")
      )
        return;
      const saved = saveRecord({ ...draft, ...input }, state, id, {
        acknowledged: true,
        keepSeparate: keep.checked,
      });
      const previousRate =
        draft || !p
          ? singingRate(state.songs, state.performances, {
              settings: state.settings,
            })
          : undefined;
      await commit(saved.data);
      if (draft || !p) analytics.recordAdded();
      if (draft) {
        resultDraft = null;
        release();
        editOrigin = null;
        resultView(saved.record, { previousRate, newRecord: true });
        return;
      }
      say("保存しました。");
      if (preview && id === ephemeralId) resultView(saved.record);
      else if (!p) {
        release();
        resultView(saved.record, { previousRate, newRecord: true });
      } else if (editOrigin?.kind === "song") {
        release();
        if (saved.record.songId) details(saved.record.songId);
        else resultView(saved.record);
      } else {
        release();
        showEditOrigin();
      }
    } catch (e) {
      errors.textContent = e.message;
    } finally {
      submit.disabled = false;
    }
  };
  target.append(form);
  if (!draft && p?.sungDate && p.songId && p.reviewReasons.includes("order"))
    target.append(
      button("同日の順番を確認", async () => {
        if (await leave())
          orderView(p.songId, p.sungDate, () => edit(p.id, editOrigin));
      }),
    );
  if (p && !draft)
    target.append(
      button(
        "この歌唱記録を削除",
        async () => {
          if (
            !confirm(
              `${label(p)} / ${p.sungDate || "日付不明"} / ${format(p)}\nこの歌唱記録を削除しますか？`,
            )
          )
            return;
          const data = structuredClone(state);
          data.performances = data.performances.filter((q) => q.id !== id);
          compact(data);
          await commit(data);
          release();
          if (editOrigin?.kind === "day") showEditOrigin();
          else render();
        },
        "danger",
      ),
    );
}
function orderView(songId, date, after = () => details(songId)) {
  let ids = state.performances
    .filter((p) => p.songId === songId && p.sungDate === date)
    .sort(
      (a, b) =>
        (a.sameDayOrder ?? Infinity) - (b.sameDayOrder ?? Infinity) ||
        compareAddedOrder(b, a),
    )
    .map((p) => p.id);
  const draw = (focusedId = null, direction = null) => {
    heading("同日の歌唱順", { scroll: focusedId === null });
    root.append(el("p", `${date}：古い順に上から並べてください。`));
    ids.forEach((id, i) => {
      const p = state.performances.find((p) => p.id === id);
      const card = section(recordScoreLine(`${i + 1}番目 / `, p));
      for (const [title, delta] of [
        ["上へ", -1],
        ["下へ", 1],
      ]) {
        const b = button(title, () => {
          [ids[i], ids[i + delta]] = [ids[i + delta], ids[i]];
          dirty = true;
          draw(id, title);
        });
        b.setAttribute("aria-label", `${i + 1}番目の${format(p)}を${title}`);
        b.disabled = i + delta < 0 || i + delta >= ids.length;
        card.append(b);
        if (id === focusedId && title === direction) {
          queueMicrotask(() => {
            const target = b.disabled
              ? card.querySelector("button:not(:disabled)")
              : b;
            target?.focus();
          });
        }
      }
      root.append(card);
    });
    root.append(
      button(
        "この順番で保存",
        async () => {
          await commit(reorder(state, ids));
          after();
        },
        "primary",
      ),
      button("あとで確認", async () => {
        if (await leave()) after();
      }),
    );
  };
  draw();
}
function settingsView({ backupOpen = false, target = root } = {}) {
  heading("設定", { swipe: "tab", target });
  mountPreferences(target, state.settings, {
    onSave: settings,
    onDirty: (value) => {
      dirty = value;
    },
  });
  const pending = state.performances.filter(
    (p) => p.status === "needsReview",
  ).length;
  if (pending)
    target.append(
      button(
        `記録の見直し（${pending}件）`,
        () => navigate("review"),
        "text-button",
      ),
    );
  const data = fold("記録の保存・復元");
  data.className = "fold settings-group";
  data.open = backupOpen;
  data.append(
    button(
      "記録をファイルに保存",
      () => runSettingsAction(exportData),
      "primary",
    ),
  );
  appendBackupDownload(data);
  if (lastExport)
    data.append(
      el("p", "保存先を確認してください。", {
        className: "muted",
      }),
      button("保存できた", () =>
        runSettingsAction(async () => {
          await settings({
            lastUserConfirmedBackupAt: new Date().toISOString(),
            lastUserConfirmedBackupRevision: lastExport.revision,
          });
          lastExport = null;
          settingsView({ backupOpen: true });
        }),
      ),
    );
  else if (state.settings.lastUserConfirmedBackupAt)
    data.append(
      el(
        "p",
        "保存確認：" +
          new Date(state.settings.lastUserConfirmedBackupAt).toLocaleDateString(
            "ja-JP",
          ),
        { className: "muted" },
      ),
    );
  const add = fold("記録ファイルの追加");
  add.append(
    el("p", "今の記録を残して追加します。", {
      className: "muted",
    }),
  );
  const appendFile = el("input", null, {
    type: "file",
    accept: ".json,application/json",
    id: "append-records",
  });
  const appendError = el("p", "", {
    role: "alert",
    className: "error",
    tabIndex: -1,
  });
  appendFile.onchange = async () => {
    appendError.textContent = "";
    const selected = appendFile.files[0];
    if (!selected) return;
    try {
      if (!(await runSettingsAction(() => restore(selected, "append"))))
        appendFile.value = "";
    } catch (error) {
      appendError.textContent = error.message;
      appendError.focus();
    }
  };
  add.append(
    el("label", "追加する記録ファイル", { htmlFor: "append-records" }),
    appendFile,
    appendError,
  );
  const replace = fold("保存ファイルからの復元");
  replace.append(
    el("p", "今の記録をすべて置き換えます。", { className: "muted" }),
  );
  const file = el("input", null, {
    type: "file",
    accept: ".json,application/json",
    id: "restore",
  });
  const error = el("p", "", {
    role: "alert",
    className: "error",
    tabIndex: -1,
  });
  file.onchange = async () => {
    error.textContent = "";
    const selected = file.files[0];
    if (!selected) return;
    try {
      if (!(await runSettingsAction(() => restore(selected)))) file.value = "";
    } catch (e) {
      error.textContent = e.message;
      error.focus();
    }
  };
  replace.append(
    el("label", "置き換えに使うファイル", { htmlFor: "restore" }),
    file,
    error,
  );
  data.append(add, replace);
  target.append(data);
  const disposeUpdates = mountUpdateControls(
    target,
    updates,
    () => !dirty && !busy && !saving,
  );
  const advanced = fold("保存容量の確認・整理");
  advanced.className = "fold settings-group";
  const disposeStorage = mountStorageControls(advanced, updates);
  target.append(advanced);
  const install = fold("ホーム画面への追加");
  install.className = "fold settings-group";
  install.append(
    el("p", "Safariの共有 → ホーム画面に追加", { className: "muted" }),
  );
  const share = fold("アプリの共有");
  share.className = "fold settings-group";
  const publicUrl = "https://magicponzu.github.io/karaoke-score-pwa/";
  const urlField = el("input", null, {
    type: "url",
    id: "share-app-url",
    value: publicUrl,
    readOnly: true,
  });
  const copyStatus = el("p", "", {
    role: "status",
    className: "muted update-status",
  });
  share.append(
    el("label", "公開URL", { htmlFor: "share-app-url" }),
    urlField,
    button(
      "URLをコピー",
      async () => {
        await navigator.clipboard.writeText(publicUrl);
        copyStatus.textContent = "アプリのURLをコピーしました。";
      },
      "",
      () => {
        urlField.focus();
        urlField.select();
        copyStatus.textContent =
          "自動でコピーできませんでした。選択したURLをコピーしてください。";
      },
    ),
    copyStatus,
  );
  target.append(install, share);
  target.append(usageGuide());
  target.append(el("p", `バージョン ${APP_VERSION}`, { className: "version" }));
  const cleanup = () => {
    disposeUpdates();
    disposeStorage();
  };
  if (target === root) viewCleanup = cleanup;
  else cleanup();
}

function appendBackupDownload(parent) {
  if (lastExport?.url)
    parent.append(
      el("a", "ファイルをダウンロード", {
        href: lastExport.url,
        download: lastExport.name,
        className: "download-link",
      }),
    );
}
async function exportData(after = () => settingsView({ backupOpen: true })) {
  const snapshot = backup(state),
    revision = state.dataRevision;
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
    type: "application/json",
  });
  const stamp = new Date();
  const name = `karaoke-backup-${stamp.getFullYear()}${String(stamp.getMonth() + 1).padStart(2, "0")}${String(stamp.getDate()).padStart(2, "0")}-${String(stamp.getHours()).padStart(2, "0")}${String(stamp.getMinutes()).padStart(2, "0")}${String(stamp.getSeconds()).padStart(2, "0")}.json`;
  const f = new File([blob], name, { type: "application/json" });
  if (lastExport?.url) URL.revokeObjectURL(lastExport.url);
  lastExport = { revision, ...createBackupDownload(f) };
  await settings({
    lastExportAttemptAt: new Date().toISOString(),
    lastExportAttemptRevision: revision,
  });
  say("バックアップを用意しました。");
  after();
}
async function restore(file, mode = "replace") {
  if (!file) return;
  const request = ++restoreRequest;
  const payload = await readBackup(file);
  if (request !== restoreRequest) return;
  restorePayload = payload;
  if (mode === "append") await showAppendReview(payload);
  else await showRestoreReview(payload);
}
async function showAppendReview(payload, current = null, message = "") {
  const latest = current || (await read());
  if (restorePayload !== payload) return;
  state = latest;
  const merged = mergeRecords(state, payload.data);
  heading("追加内容の確認");
  dirty = true;
  root.append(
    el("p", "ファイル：" + payload.name),
    el(
      "p",
      "作成日時：" + new Date(payload.exportedAt).toLocaleString("ja-JP"),
    ),
    el(
      "p",
      `現在${state.performances.length}件に${merged.added}件を追加します。追加後は${merged.data.performances.length}件です。`,
    ),
    el(
      "p",
      `すでに取り込んだ同じ記録は${merged.skipped}件です。同じ識別情報の記録は現在の編集を優先し、上書きしません。`,
    ),
  );
  if (merged.categoryUpdates)
    root.append(
      el(
        "p",
        `${merged.categoryUpdates}曲のカテゴリを反映します。設定済みのカテゴリはそのまま残します。`,
      ),
    );
  if (merged.orderGroups)
    root.append(
      el(
        "p",
        `${merged.orderGroups}曲で既存記録と歌った日が重なります。追加後に「見直し」から同日の順番を確認してください。`,
      ),
    );
  if (merged.duplicates)
    root.append(
      el(
        "p",
        `${merged.duplicates}件は曲名・日付・点数が既存記録と同じです。追加後に重複の可能性を確認してください。`,
      ),
    );
  if (message)
    root.append(el("p", message, { role: "alert", className: "error" }));
  const errorBox = el("p", "", {
    role: "alert",
    className: "error",
    tabIndex: -1,
  });
  const plan = { revision: state.dataRevision, ...merged };
  root.append(
    button("追加をキャンセル", () => {
      restorePayload = null;
      restoreRequest++;
      dirty = false;
      settingsView();
    }),
    errorBox,
    button(
      "この内容で記録を追加",
      async () => {
        saving = true;
        let result;
        try {
          result = await attemptAppend(plan, { read, write });
        } finally {
          saving = false;
        }
        if (result.status === "changed") {
          await showAppendReview(
            payload,
            result.current,
            "別の画面で記録が変わったため、まだ追加していません。最新の件数を確認してください。",
          );
          return;
        }
        state = result.state;
        restorePayload = null;
        dirty = false;
        lastExport = null;
        say(
          result.status === "unchanged"
            ? "反映できる変更はありませんでした。"
            : `${merged.added}件の記録を追加しました。${merged.categoryUpdates ? "カテゴリを" + merged.categoryUpdates + "曲に反映しました。" : ""}`,
        );
        render();
      },
      "primary",
      (error) => {
        errorBox.textContent = error.message;
        errorBox.focus();
      },
    ),
  );
}
async function showRestoreReview(payload, current = null, message = "") {
  const latest = current || (await read());
  if (restorePayload !== payload) return;
  state = latest;
  heading("復元内容の確認");
  dirty = true;
  const summary = (data) =>
    data.songs.length +
    "曲・" +
    data.performances.length +
    "記録・要確認" +
    data.performances.filter((p) => p.status === "needsReview").length +
    "件";
  root.append(
    el("p", "ファイル：" + payload.name),
    el(
      "p",
      "バックアップ作成日時：" +
        new Date(payload.exportedAt).toLocaleString("ja-JP"),
    ),
    el("p", "現在：" + summary(state)),
    el("p", "復元後：" + summary(payload.data)),
    el("p", "現在の記録を、このファイルの内容に全て置き換えます。"),
  );
  if (message)
    root.append(el("p", message, { role: "alert", className: "error" }));
  root.append(
    button("復元をキャンセル", () => {
      restorePayload = null;
      restoreRequest++;
      dirty = false;
      settingsView();
    }),
  );
  if (backupRequired(state)) {
    root.append(
      el(
        "p",
        "先に現在の記録をバックアップし、ファイルに保存できたことを確認してください。",
      ),
      button(
        "現在の記録をバックアップ",
        () => exportData(() => showRestoreReview(payload)),
        "primary",
      ),
    );
    appendBackupDownload(root);
    if (lastExport)
      root.append(
        button("ファイルに保存できたことを確認しました", async () => {
          await settings({
            lastUserConfirmedBackupAt: new Date().toISOString(),
            lastUserConfirmedBackupRevision: lastExport.revision,
          });
          lastExport = null;
          await showRestoreReview(payload);
        }),
      );
    return;
  }
  const plan = { revision: state.dataRevision, data: payload.data };
  const errorBox = el("p", "", {
    role: "alert",
    className: "error",
    tabIndex: -1,
  });
  root.append(
    errorBox,
    button(
      "現在の記録を置き換えて復元",
      async () => {
        saving = true;
        let result;
        try {
          result = await attemptRestore(plan, { read, write });
        } finally {
          saving = false;
        }
        if (result.status !== "restored") {
          await showRestoreReview(
            payload,
            result.current,
            "別の画面で記録が変更されました。まだ復元していません。最新の件数とバックアップを確認し、もう一度操作してください。",
          );
          return;
        }
        state = result.state;
        restorePayload = null;
        dirty = false;
        lastExport = null;
        say("復元しました。");
        render();
      },
      "danger",
      (error) => {
        errorBox.textContent = error.message;
        errorBox.focus();
      },
    ),
  );
}
function prepare() {
  return updates.prepare();
}
window.addEventListener("beforeunload", (e) => {
  if (dirty || busy) {
    e.preventDefault();
    e.returnValue = "";
  }
});
document.addEventListener("visibilitychange", () =>
  document.body.classList.toggle("hidden-preview", document.hidden),
);
window.addEventListener("pagehide", () => {
  controller?.abort();
  release();
});
const reloadGuard = createReloadGuard(
  navigator.serviceWorker,
  () => !busy && !dirty && !saving,
  () => location.reload(),
);

startAutoUpdates({
  updates,
  canApply: () => !busy && !dirty && !saving,
  onIdle: () => reloadGuard.check(),
  window,
  document,
});
analytics.start();
try {
  await refresh();
  render();
  prepare();
} catch (e) {
  heading("記録の読み込みエラー");
  root.append(
    el(
      "p",
      "元のデータは初期化していません。別の画面を閉じて再試行してください。",
    ),
    el("p", e.message),
    button("再試行", () => location.reload()),
  );
}
