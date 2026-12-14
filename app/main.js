import { startAutoUpdates } from "./auto-updates.js";
import { createAnalytics } from "./analytics.js";
import { MEASUREMENT_ID } from "./analytics-config.js";
import { scoreTrend } from "./score-trend.js";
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
  scoreNode,
  compareSongRows,
  latestSungDate,
} from "./ui.js";
import { createUpdates, createReloadGuard } from "./updates.js";
import { mountUpdateControls } from "./updates-view.js";
import { mountStatistics, singingRateResult } from "./statistics-view.js";
import { singingRate } from "./statistics.js";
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
  compareHistory,
  entryCategory,
} from "./preferences.js";
import { mountPreferences } from "./preferences-view.js";
const analytics = createAnalytics({
  measurementId: MEASUREMENT_ID,
  window,
  document,
});
const root = document.querySelector("#app"),
  notice = document.querySelector("#notice");
let state,
  tab = "songs",
  dirty = false,
  busy = false,
  saving = false,
  controller = null,
  preview = null,
  ephemeralId = null,
  ocrReady = false,
  sort = "score",
  filter = "",
  categoryFilter = "all",
  songOrigin = "songs",
  searchTerm = "",
  listOptionsOpen = false,
  lastExport = null,
  resultDraft = null,
  nameObservations = null,
  cameraSession = null;
const dataPreferences = { category: "all", query: "", sort: "count" };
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
function heading(text, { scroll = true } = {}) {
  viewCleanup?.();
  viewCleanup = null;
  const title = el("h1", text, { tabIndex: -1 });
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
async function navigate(next) {
  if (!(await leave())) return;
  notice.textContent = "";
  tab = next;
  songOrigin = next === "data" ? "data" : "songs";
  await refresh();
  render();
}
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
  ({
    songs,
    import: importView,
    data: dataView,
    review,
    settings: settingsView,
  })[tab]();
}
function backToSongs() {
  songs({ restore: true });
}
function openSong(id, origin = "songs") {
  songOrigin = origin;
  if (origin === "data") {
    dataScroll = window.scrollY;
    dataFocusId = id;
  }
  if (origin === "songs") {
    listScroll = window.scrollY;
    listFocusId = id;
  }
  details(id);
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
  else backToSongs();
}

document
  .querySelectorAll("nav button")
  .forEach(
    (b) =>
      (b.onclick = () => navigate(b.dataset.tab).catch((e) => say(e.message))),
  );
function songs({ restore = false } = {}) {
  tab = "songs";
  renderNav();
  heading("曲一覧", { scroll: !restore });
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
  );
  controls.append(fields);
  const list = el("div", null, { className: "song-list" });
  const paint = () => {
    list.replaceChildren();
    const query = searchTerm.normalize("NFKC").toLocaleLowerCase("ja").trim();
    const items = state.songs
      .map((song) => ({
        ...song,
        ps: state.performances.filter((p) => p.songId === song.id),
      }))
      .map((song) => ({
        ...song,
        avg: average(song.ps, state.settings),
        lastSungDate: latestSungDate(song.ps),
      }))
      .filter(
        (song) =>
          categoryMatches(song, categoryFilter) &&
          (!filter || song.artist === filter) &&
          (!query ||
            (song.title + " " + song.artist)
              .normalize("NFKC")
              .toLocaleLowerCase("ja")
              .includes(query)),
      )
      .sort((a, b) => compareSongRows(a, b, sort));
    for (const song of items) {
      const row = button("", () => openSong(song.id), "song");
      row.dataset.songId = song.id;
      const identity = el("span", null, { className: "song-identity" });
      identity.append(
        el("span", categoryLabel(song.category), {
          className: "category category-" + (song.category || "none"),
        }),
        el("strong", song.title),
        el("small", song.artist),
      );
      const values = el("span", null, { className: "song-values" });
      values.append(
        scoreNode(song.avg),
        el("small", `歌唱回数：${song.ps.length}回`, {
          className: "song-count",
        }),
      );
      row.append(identity, values);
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
        button("記録を追加", () => navigate("import"), "primary"),
      );
  };
  search.oninput = () => {
    searchTerm = search.value;
    paint();
  };
  root.append(search, controls, list);
  paint();
  if (restore)
    requestAnimationFrame(() => {
      root
        .querySelector('[data-song-id="' + listFocusId + '"]')
        ?.focus({ preventScroll: true });
      window.scrollTo(0, listScroll);
    });
}

function dataView({ restore = false } = {}) {
  heading("データ", { scroll: !restore });
  mountStatistics(root, state, {
    preferences: dataPreferences,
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

function details(id) {
  tab = songOrigin === "data" ? "data" : "songs";
  renderNav();
  const song = state.songs.find((song) => song.id === id);
  if (!song) return render();
  heading(song.title);
  const back = button(
    songOrigin === "data" ? "‹ データ" : "‹ 曲一覧",
    async () => {
      if (await leave()) {
        if (songOrigin === "data") dataView({ restore: true });
        else backToSongs();
      }
    },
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
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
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
function importView() {
  edit(null, { kind: "import" });
  const options = section(el("h2", "写真からの記録（β版）"));
  const guided = button("枠に合わせて撮影", async () => {
    if (await leave()) cameraGuideView();
  });
  guided.dataset.photo = "true";
  guided.disabled = !ocrReady;
  options.append(guided);
  for (const [text, source] of [
    ["カメラで撮る", "cameraEntry"],
    ["写真を選ぶ", "libraryEntry"],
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
    control.dataset.photo = "true";
    control.disabled = !ocrReady;
    options.append(control, input);
  }
  if (!ocrReady)
    options.append(button("読み取りを使えるようにする", () => prepare()));
  root.append(options);
  viewCleanup = updates.subscribe((next) => {
    for (const control of options.querySelectorAll("button[data-photo]"))
      control.disabled = !next.ready;
  });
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
  { previousRate, elapsed, timedOut, unsupported = false, layout = "" } = {},
) {
  heading("保存完了");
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
      button(
        "履歴を見る",
        async () => {
          if (await leave()) details(p.songId);
        },
        "text-button",
      ),
    );
  root.append(actions);
  root.append(
    singingRateResult(
      singingRate(state.songs, state.performances, {
        settings: state.settings,
      }),
      previousRate,
    ),
  );
}

function edit(id, origin = null, suggestedSong = null, draft = null) {
  editOrigin = origin || editOrigin || { kind: tab };
  const p = draft
    ? saveRecord(draft, state).record
    : state.performances.find((p) => p.id === id);
  heading(draft ? "読み取り内容の確認" : p ? "記録の編集" : "記録の追加");
  if (suggestedSong) {
    dirty = true;
    root.append(
      el(
        "p",
        "登録済みの曲を入力しました。点数と日付も確認して保存してください。",
      ),
    );
  }
  if (!draft && id !== ephemeralId) release();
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
  } else showPhoto();
  const cancel = button("キャンセル", async () => {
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
            }).score
          : undefined;
      await commit(saved.data);
      if (draft || !p) analytics.recordAdded();
      if (draft) {
        resultDraft = null;
        release();
        editOrigin = null;
        resultView(saved.record, { previousRate });
        return;
      }
      say("保存しました。");
      if (preview && id === ephemeralId) resultView(saved.record);
      else if (!p) {
        release();
        resultView(saved.record, { previousRate });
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
  root.append(form);
  if (!draft && p?.sungDate && p.songId && p.reviewReasons.includes("order"))
    root.append(
      button("同日の順番を確認", async () => {
        if (await leave())
          orderView(p.songId, p.sungDate, () => edit(p.id, editOrigin));
      }),
    );
  if (p && !draft)
    root.append(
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
          render();
        },
        "danger",
      ),
    );
}
function orderView(songId, date, after = () => details(songId)) {
  let ids = state.performances
    .filter((p) => p.songId === songId && p.sungDate === date)
    .sort((a, b) => (a.sameDayOrder ?? Infinity) - (b.sameDayOrder ?? Infinity))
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
function settingsView({ backupOpen = false } = {}) {
  heading("設定");
  mountPreferences(root, state.settings, {
    onSave: settings,
    onDirty: (value) => {
      dirty = value;
    },
  });
  const pending = state.performances.filter(
    (p) => p.status === "needsReview",
  ).length;
  if (pending)
    root.append(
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
  root.append(data);
  const disposeUpdates = mountUpdateControls(
    root,
    updates,
    () => !dirty && !busy && !saving,
  );
  const advanced = fold("保存容量の確認・整理");
  advanced.className = "fold settings-group";
  const disposeStorage = mountStorageControls(advanced, updates);
  root.append(advanced);
  const install = fold("ホーム画面への追加");
  install.className = "fold settings-group";
  install.append(
    el("p", "Safariの共有 → ホーム画面に追加", { className: "muted" }),
  );
  root.append(install);
  const guide = fold("このアプリの使い方・注意点");
  guide.className = "fold settings-group app-guide";
  for (const [title, paragraphs] of [
    [
      "記録と振り返り",
      [
        "「記録を追加」で歌った日付・曲名・アーティスト・点数を入力します。写真からの読み取りも使えます。",
        "「曲一覧」は検索・並び替え・絞り込みに対応しています。曲を選択すると、歌唱履歴や点数の推移を確認できます。",
        "「データ」では全体の集計を確認できます。平均の計算方法や表示するカテゴリは設定で変更できます。",
      ],
    ],
    [
      "写真読み取り（β版）",
      [
        "写真から曲名・アーティスト・点数を読み取ります。アプリから撮影すると撮影日が入り、保存済みの写真を選ぶと画面の日付を読み取ります。",
        "読み取りは約10秒で終了し、読めた項目を残します。読み取った内容を写真と見比べ、誤りは編集してください。",
        "すべての採点画面や撮影条件に対応しているわけではありません。読めないときは手入力を利用できます。",
      ],
    ],
    [
      "保存場所と仕組み",
      [
        "このアプリは、ブラウザーで動くWebアプリです。曲・歌唱記録・設定は、使っている端末のブラウザー内のデータベース（IndexedDB）に保存します。アプリを閉じても通常はデータが残りますが、保存は保証されません。",
        "記録を管理するサーバーやアカウントはありません。別の端末・別のブラウザーとは自動同期しません。Safariとホーム画面のアプリでも、記録が別扱いになる場合があります。普段使う開き方を決めておくと安心です。",
      ],
    ],
    [
      "バックアップと復元",
      [
        "端末の故障・紛失・機種変更、ブラウザーのサイトデータ削除、容量不足などで記録が失われることがあります。ホーム画面への追加や「記録を消えにくくする」だけでは、記録の保全を保証できません。サーバーに記録の控えがないため、開発者側での復旧もできません。",
        "定期的に「記録の保存・復元」から「記録をファイルに保存」を選び、「ファイルをダウンロード」を押してください。端末の「ファイル」などで実際に保存できたことを確認してから「保存できた」を押します。用意しただけではバックアップは完了しません。",
        "バックアップは曲と歌唱記録をまとめたJSONファイルです。写真や、平均の計算方法・カテゴリの表示などの端末設定は含みません。「記録ファイルの追加」は今の記録を残して追加し、「保存ファイルからの復元」は今の記録をすべて置き換えます。復元前には現在の記録も保存してください。",
      ],
    ],
    [
      "通信とプライバシー",
      [
        "写真の文字読み取りと記録の集計は端末内で行います。通常のアプリ処理で、写真や歌唱記録を外部のAIサービスや記録用サーバーへ送信することはありません。写真そのものはアプリに保存せず、読み取った文字や点数などを保存します。写真ライブラリにある元写真はそのまま残ります。",
        "アプリ本体と読み取り用ファイルはGitHub Pagesから取得します。この通信ではIPアドレスなどの接続情報が配信元に伝わります。バックアップをiCloud Driveなどへ保存する場合や、端末に未取得のクラウド上の写真を開く場合は、そのサービスとの通信が発生します。",
        "共有端末では、同じブラウザーを使う人に記録を見られる可能性があります。バックアップにも曲名・日付・点数などが入るため、保管先や取り扱いに注意してください。",
      ],
    ],
    [
      "オフラインと更新",
      [
        "初回は本体と読み取り用ファイルの取得に約34 MiBの通信が必要です。必要なファイルが端末にそろえばオフラインでも使えます。ファイルが削除された場合の再取得や更新には通信が必要で、契約回線によって通信料金がかかります。",
        "アプリのファイルは端末に一時保存（キャッシュ）されます。これは歌唱記録のデータベースとは別です。「一時ファイルを整理」は更新前の古いアプリファイルを対象にし、歌唱記録は削除しません。",
        "新しい版は自動で取得し、入力・読み取り・保存が終わると自動更新します。「アプリの更新」から手動でも確認できます。配信サービスの停止やOS・ブラウザーの変更などで、取得・更新・一部の機能が使えなくなる場合があります。端末に準備済みのファイルが残っている間はオフラインで利用できますが、将来の動作を保証するものではありません。",
      ],
    ],
  ]) {
    guide.append(el("h3", title));
    for (const paragraph of paragraphs) guide.append(el("p", paragraph));
  }
  guide.append(el("h3", "クレジット"), el("p", "制作：早川航太"));
  root.append(guide);
  root.append(el("p", `バージョン ${APP_VERSION}`, { className: "version" }));
  viewCleanup = () => {
    disposeUpdates();
    disposeStorage();
  };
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
updates.subscribe((next) => {
  ocrReady = next.ready;
});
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
