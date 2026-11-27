import {
  average,
  saveRecord,
  reorder,
  compact,
  backup,
  reasons,
} from "./domain.js";
import { read, write } from "./store.js";
import { recognize } from "./ocr.js";
import { mountCameraGuide } from "./camera.js";
import { el, button as actionButton, section } from "./ui.js";
import { createUpdates, createReloadGuard } from "./updates.js";
import { mountUpdateControls } from "./updates-view.js";
import { recordInputErrors } from "./form-fields.js";
import { readBackup, backupRequired, attemptRestore } from "./backups.js";
import { createBackupDownload } from "./backup-export.js";
import { mountStorageControls } from "./storage-view.js";
import { mountSongSuggestions, knownSongTitle } from "./song-suggestions.js";
import { mergeRecords, attemptAppend } from "./record-import.js";
import { APP_VERSION, APP_BUILD } from "./version.js";
const root = document.querySelector("#app"),
  notice = document.querySelector("#notice"),
  prep = document.querySelector("#preparation");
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
  lastExport = null,
  resultDraft = null,
  cameraSession = null;
const say = (m) => (notice.textContent = m);
const button = (
  text,
  action,
  cls = "",
  onError = (error) => say(error.message),
) => actionButton(text, action, cls, onError);
const updates = createUpdates({ build: APP_BUILD });
let photoOptionsOpen = false;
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
  sort = state.settings?.sort === "artist" ? "artist" : "score";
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
async function navigate(next) {
  if (!(await leave())) return;
  tab = next;
  await refresh();
  render();
}
function renderNav() {
  document.querySelectorAll("nav button").forEach((b) => {
    b.removeAttribute("aria-current");
    if (b.dataset.tab === tab) b.setAttribute("aria-current", "page");
    if (b.dataset.tab === "review")
      b.textContent = `要確認 ${state.performances.filter((p) => p.status === "needsReview").length}`;
  });
}
function render() {
  renderNav();
  ({ songs, import: importView, review, settings: settingsView })[tab]();
}
function backToSongs() {
  songs({ restore: true });
}
function openSong(id) {
  listScroll = window.scrollY;
  listFocusId = id;
  details(id);
}
async function changeListPreference(values, focusId) {
  try {
    await settings(values);
  } catch (error) {
    say(error.message);
  }
  if (tab === "songs") songs({ focusId });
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
function songs({ restore = false, focusId = null } = {}) {
  heading("曲一覧", { scroll: !restore && !focusId });
  const controls = section();
  const sortSelect = el("select", null, { id: "sort" });
  [
    ["score", "点数が高い順"],
    ["artist", "アーティスト順"],
  ].forEach(([value, title]) =>
    sortSelect.append(el("option", title, { value })),
  );
  sortSelect.value = sort;
  sortSelect.onchange = () => {
    sort = sortSelect.value;
    changeListPreference({ sort }, "sort");
  };
  const sl = el("label", "並び順", { htmlFor: "sort" });
  controls.append(sl, sortSelect);
  const artists = [...new Set(state.songs.map((s) => s.artist))].sort((a, b) =>
    a.localeCompare(b, "ja"),
  );
  const select = el("select", null, { id: "artist" });
  select.append(el("option", "すべてのアーティスト", { value: "" }));
  if (filter && !artists.includes(filter))
    select.append(el("option", filter + "（記録なし）", { value: filter }));
  artists.forEach((a) => select.append(el("option", a, { value: a })));
  select.value = filter;
  select.onchange = () => {
    filter = select.value;
    changeListPreference({ artistFilter: filter }, "artist");
  };
  controls.append(el("label", "アーティスト", { htmlFor: "artist" }), select);
  root.append(controls);
  const items = state.songs
    .map((s) => ({
      ...s,
      ps: state.performances.filter((p) => p.songId === s.id),
    }))
    .map((s) => ({ ...s, avg: average(s.ps) }))
    .filter((s) => s.avg !== null && (!filter || s.artist === filter))
    .sort(
      (a, b) =>
        (sort === "score" ? b.avg - a.avg : 0) ||
        a.artist.localeCompare(b.artist, "ja") ||
        a.title.localeCompare(b.title, "ja") ||
        a.id.localeCompare(b.id),
    );
  if (!items.length) {
    root.append(
      el(
        "p",
        filter
          ? "このアーティストの曲はありません。"
          : state.performances.length
            ? "要確認の記録があります。確認が終わると曲一覧に表示します。"
            : "まだ曲がありません。",
      ),
      button(filter ? "すべてのアーティストを表示" : "記録を追加する", () =>
        filter
          ? ((filter = ""),
            changeListPreference({ artistFilter: "" }, "artist"))
          : navigate("import"),
      ),
    );
    if (state.performances.length)
      root.append(button("要確認を見る", () => navigate("review")));
  }
  for (const s of items) {
    const b = button("", () => openSong(s.id), "song");
    b.dataset.songId = s.id;
    const t = el("span", null);
    t.append(
      el("strong", s.title),
      el("small", s.artist),
      el(
        "small",
        `集計対象${s.ps.filter((p) => p.status === "confirmed").length}回・要確認${s.ps.filter((p) => p.status === "needsReview").length}件`,
      ),
    );
    const score = el("span", null);
    score.append(
      el("small", "加重平均"),
      el("span", `${s.avg.toFixed(3)}点`, { className: "score" }),
    );
    b.append(t, score);
    root.append(b);
  }
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
  if (restore)
    requestAnimationFrame(() => {
      root
        .querySelector('[data-song-id="' + listFocusId + '"]')
        ?.focus({ preventScroll: true });
      window.scrollTo(0, listScroll);
    });
}
function details(id) {
  const s = state.songs.find((s) => s.id === id);
  if (!s) return render();
  heading(s.title);
  root.append(el("p", s.artist), button("曲一覧へ戻る", backToSongs));
  const ps = state.performances.filter((p) => p.songId === id);
  const avg = average(ps);
  root.append(
    section(
      el(
        "p",
        avg === null
          ? "集計対象の記録はまだありません。"
          : "加重平均 " + avg.toFixed(3) + "点",
      ),
      el(
        "p",
        "集計対象" +
          ps.filter((p) => p.status === "confirmed").length +
          "回・要確認" +
          ps.filter((p) => p.status === "needsReview").length +
          "件",
      ),
    ),
  );
  for (const status of ["confirmed", "needsReview"]) {
    root.append(
      el(
        "h2",
        status === "confirmed"
          ? "集計対象の歌唱記録"
          : "要確認（平均の対象外）",
      ),
    );
    for (const p of ps
      .filter((p) => p.status === status)
      .sort(
        (a, b) =>
          (b.sungDate || "").localeCompare(a.sungDate || "") ||
          (b.sameDayOrder || 0) - (a.sameDayOrder || 0),
      )) {
      const card = section(
        el(
          "p",
          `${p.sungDate || "日付不明"}${p.sameDayOrder ? `・この日の${p.sameDayOrder}回目` : ""} / ${format(p)}`,
        ),
      );
      if (p.reviewReasons.length) card.append(el("p", explain(p)));
      card.append(
        button("この記録を編集", () => edit(p.id, { kind: "song", id })),
      );
      if (p.sungDate && ps.filter((q) => q.sungDate === p.sungDate).length > 1)
        card.append(
          button("同日の順番を確認", () => orderView(id, p.sungDate)),
        );
      root.append(card);
    }
  }
}
function review() {
  heading("要確認");
  const ps = state.performances
    .filter((p) => p.status === "needsReview")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (!ps.length) root.append(el("p", "要確認の記録はありません。"));
  for (const p of ps)
    root.append(
      section(
        el("h2", label(p)),
        el("p", `${p.sungDate || "日付不明"} / ${format(p)}`),
        el("p", explain(p)),
        button("確認・修正する", () => edit(p.id, { kind: "review" })),
      ),
    );
}
function importView() {
  heading("取り込み");
  root.append(
    el("p", "日付・曲名・アーティスト・点数を入力して記録できます。"),
    button("手入力で記録", () => edit(null, { kind: "import" }), "primary"),
  );
  const options = el("details", null, { open: photoOptionsOpen });
  options.ontoggle = () => {
    photoOptionsOpen = options.open;
  };
  options.append(
    el("summary", "写真から読み取る（試験機能）"),
    el(
      "p",
      "読み取りには誤字や未入力が残るため、結果は写真と見比べて確認してください。",
    ),
    el(
      "p",
      "写真はこの端末内で読み取ります。写真は保存せず、結果を閉じると比較できなくなります。",
    ),
  );
  const guided = button("ガイド付きで撮影", cameraGuideView);
  guided.disabled = !ocrReady;
  options.append(guided);
  for (const [text, source] of [
    ["標準カメラで撮影", "cameraEntry"],
    ["保存済み写真を選ぶ", "libraryEntry"],
  ]) {
    const input = el("input", null, { type: "file", accept: "image/*" });
    input.hidden = true;
    if (source === "cameraEntry") input.setAttribute("capture", "environment");
    input.onchange = () => {
      if (input.files[0])
        runOCR(input.files[0], source).catch((error) => say(error.message));
    };
    const control = button(text, () => input.click());
    control.disabled = !ocrReady;
    options.append(control, input);
  }
  if (!ocrReady)
    options.append(
      el(
        "p",
        "写真の読み取りにはオフライン準備が必要です。設定から準備できます。",
      ),
    );
  root.append(options);
}
function cameraGuideView() {
  release();
  heading("ガイド付きで撮影");
  root.append(
    el("p", "写真は保存・送信せず、読み取り後の比較にだけ使います。"),
  );
  cameraSession = new AbortController();
  mountCameraGuide(root, {
    signal: cameraSession.signal,
    onCapture: (file) => runOCR(file, "cameraEntry"),
    onCancel: (message) => {
      release();
      say(message);
      importView();
    },
  });
}
async function runOCR(file, source) {
  if (busy) return;
  release();
  say("");
  busy = true;
  controller = new AbortController();
  const signal = controller.signal;
  let decoded = false;
  heading("写真を読み取っています");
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
    );
    if (signal.aborted) return;
    resultDraft = { ...values, source };
    const saved = saveRecord(resultDraft, state);
    await commit(saved.data);
    ephemeralId = saved.record.id;
    resultDraft = null;
    busy = false;
    resultView(
      saved.record,
      values.elapsedMs,
      values.timedOut,
      values.unsupportedLayout,
      values.layout,
    );
  } catch (e) {
    if (signal.aborted) return;
    busy = false;
    if (!decoded) {
      release();
      say("画像を開けませんでした。JPEGなど別の形式で選び直してください。");
      render();
    } else if (resultDraft) {
      heading("保存できませんでした");
      root.append(
        el("p", e.message),
        button("保存を再試行", async () => {
          await refresh();
          const saved = saveRecord(resultDraft, state);
          await commit(saved.data);
          ephemeralId = saved.record.id;
          resultDraft = null;
          resultView(saved.record);
        }),
      );
      dirty = true;
    } else {
      heading("読み取りを完了できませんでした");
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
function resultView(p, elapsed, timedOut, unsupported = false, layout = "") {
  heading(
    p.status === "confirmed" ? "保存しました" : "要確認として保存しました",
  );
  root.append(
    el("p", label(p)),
    el("p", `${p.sungDate || "日付不明"} / ${format(p)}`),
    el("p", explain(p)),
    el(
      "p",
      p.status === "needsReview"
        ? "要確認の記録は平均にはまだ含まれません。"
        : "この記録は平均の集計対象です。",
    ),
  );
  if (unsupported)
    root.append(
      el(
        "p",
        "この採点画面の配置はまだ自動読み取りに対応していません。今すぐ修正から手入力できます。",
      ),
    );
  if (layout)
    root.append(
      el(
        "p",
        layout === "heart-bonus"
          ? "ハートボーナスの配置に合わせて読み取りました。写真と4項目を見比べて確認してください。"
          : "金色の得点表示の配置に合わせて読み取りました。写真と4項目を見比べて確認してください。",
      ),
    );
  if (elapsed)
    root.append(
      el(
        "p",
        `処理時間 ${(elapsed / 1000).toFixed(1)}秒${timedOut ? "（30秒で打ち切り）" : ""}`,
      ),
    );
  showPhoto();
  root.append(
    button(
      "今すぐ修正",
      () => edit(p.id, { kind: "result", id: p.id }),
      "primary",
    ),
    button("続けて取り込む", async () => {
      await leave();
      render();
    }),
  );
}
function edit(id, origin = null) {
  editOrigin = origin || editOrigin || { kind: tab };
  const p = state.performances.find((p) => p.id === id);
  heading(p ? "記録を編集" : "手入力で記録");
  if (id !== ephemeralId) release();
  showPhoto();
  const form = el("form", null, { noValidate: true });
  const fields = {},
    fieldErrors = {};
  const errors = el("p", "", { className: "error", role: "alert" });
  for (const [name, title, value, type] of [
    ["date", "歌った日付", p?.sungDate || "", "date"],
    ["title", "曲名", p?.titleCandidate || "", "text"],
    ["artist", "アーティスト", p?.artistCandidate || "", "text"],
    [
      "score",
      "点数（0〜100点、小数3桁まで）",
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
    if (name === "score") input.inputMode = "decimal";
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
  mountSongSuggestions({
    title: fields.title,
    artist: fields.artist,
    songs: state.songs,
    onChange: () => {
      dirty = true;
    },
  });
  if (p?.dateCandidate)
    form.append(
      el("p", `写真の表示：${p.dateCandidate}（年を補ってください）`),
    );
  if (p?.reviewReasons.length) form.append(el("p", explain(p)));
  const ack = el("input", null, { type: "checkbox", id: "ack" }),
    keep = el("input", null, { type: "checkbox", id: "keep" });
  if (p?.reviewReasons.includes("unknown")) {
    const l = el("label", null);
    l.append(
      ack,
      document.createTextNode("4項目を見比べ、入力内容を確認しました"),
    );
    form.append(l);
  }
  if (p?.reviewReasons.includes("duplicate")) {
    form.append(el("h2", "既存の記録を確認"));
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
          el("p", `${label(q)} / ${q.sungDate || "日付不明"} / ${format(q)}`),
        ),
      );
    const l = el("label", null);
    l.append(keep, document.createTextNode("別の歌唱として残す"));
    form.append(l);
  }
  form.addEventListener("change", () => (dirty = true));
  const submit = el("button", p ? "修正を保存" : "記録を保存", {
    type: "submit",
    className: "primary",
  });
  form.append(errors, submit);
  form.onsubmit = async (e) => {
    e.preventDefault();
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
        p &&
        p.songId &&
        (input.title !== p.titleCandidate ||
          input.artist !== p.artistCandidate);
      if (
        moved &&
        !confirm("この記録が別の曲に移動する可能性があります。保存しますか？")
      )
        return;
      const saved = saveRecord(input, state, id, {
        acknowledged: ack.checked,
        keepSeparate: keep.checked,
      });
      await commit(saved.data);
      say("保存しました。");
      if (preview && id === ephemeralId) resultView(saved.record);
      else if (!p) {
        release();
        resultView(saved.record);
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
  root.append(
    form,
    button("キャンセル", async () => {
      if (dirty && !confirm("未保存の編集を破棄しますか？")) return;
      dirty = false;
      if (editOrigin?.kind === "result" && preview && id === ephemeralId) {
        resultView(p);
        return;
      }
      if (await leave()) showEditOrigin();
    }),
  );
  if (p?.sungDate && p.songId && p.reviewReasons.includes("order"))
    root.append(
      button("同日の順番を確認", async () => {
        if (await leave())
          orderView(p.songId, p.sungDate, () => edit(p.id, editOrigin));
      }),
    );
  if (p)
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
    heading("同日の順番を確認", { scroll: focusedId === null });
    root.append(el("p", `${date}：古い順に上から並べてください。`));
    ids.forEach((id, i) => {
      const p = state.performances.find((p) => p.id === id);
      const card = section(el("p", `${i + 1}番目 / ${format(p)}`));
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
function settingsView() {
  heading("設定");
  const disposeUpdates = mountUpdateControls(
    root,
    updates,
    () => !dirty && !busy && !saving,
  );
  root.append(
    el(
      "p",
      "記録はこの端末内に保存されます。写真は保存しません。端末のデータ消失に備え、手動でバックアップしてください。",
    ),
    el(
      "p",
      `バックアップ：${state.settings.lastUserConfirmedBackupAt ? new Date(state.settings.lastUserConfirmedBackupAt).toLocaleString("ja-JP") + " に保存を確認" : "保存は未確認"}`,
    ),
  );
  if (
    state.settings.lastUserConfirmedBackupRevision !== undefined &&
    state.settings.lastUserConfirmedBackupRevision !== state.dataRevision
  )
    root.append(el("p", "バックアップ後に変更があります。"));
  root.append(button("バックアップを保存", exportData, "primary"));
  appendBackupDownload(root);
  if (lastExport)
    root.append(
      button("ファイルに保存できたことを確認しました", async () => {
        await settings({
          lastUserConfirmedBackupAt: new Date().toISOString(),
          lastUserConfirmedBackupRevision: lastExport.revision,
        });
        lastExport = null;
        settingsView();
      }),
    );
  const file = el("input", null, {
    type: "file",
    accept: ".json,application/json",
    id: "restore",
  });
  const restoreError = el("p", "", {
    role: "alert",
    className: "error",
    tabIndex: -1,
  });
  file.onchange = () => {
    restoreError.textContent = "";
    restore(file.files[0]).catch((error) => {
      restoreError.textContent = error.message;
      restoreError.focus();
    });
  };
  root.append(
    el("label", "ファイルから復元", { htmlFor: "restore" }),
    file,
    restoreError,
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
  appendFile.onchange = () => {
    appendError.textContent = "";
    restore(appendFile.files[0], "append").catch((error) => {
      appendError.textContent = error.message;
      appendError.focus();
    });
  };
  root.append(
    el("h2", "記録ファイルを追加"),
    el(
      "p",
      "現在の記録を残して、過去の記録や別の端末のJSONファイルを追加できます。",
    ),
    el("label", "記録を追加する（JSON）", { htmlFor: "append-records" }),
    appendFile,
    appendError,
  );
  const disposeStorage = mountStorageControls(root, updates);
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
async function exportData(after = settingsView) {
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
  say(
    "バックアップを用意しました。「ファイルをダウンロード」を押して端末に保存してください。",
  );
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
  heading("追加する記録を確認");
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
  if (merged.orderGroups)
    root.append(
      el(
        "p",
        `${merged.orderGroups}曲で既存記録と歌った日が重なります。追加後に「要確認」から同日の順番を確認してください。`,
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
            ? "このファイルの記録はすでに取り込まれています。"
            : `${merged.added}件の記録を追加しました。`,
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
  heading("復元内容を確認");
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
  const changed = ocrReady !== next.ready;
  ocrReady = next.ready;
  prep.textContent = next.preparation;
  if (
    changed &&
    tab === "import" &&
    !busy &&
    !dirty &&
    !saving &&
    root.querySelector("h1")?.textContent === "取り込み"
  )
    importView();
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

try {
  await refresh();
  render();
  if (
    !navigator.standalone &&
    !matchMedia("(display-mode: standalone)").matches
  ) {
    const guide = el(
      "p",
      "iPhoneではSafariの共有メニューから「ホーム画面に追加」し、追加したアイコンで開いて準備を完了してください。Safariに既存記録がある場合は先に手動バックアップしてください。",
    );
    document.querySelector("header").after(guide);
    guide.className = "card";
  }
  prepare();
} catch (e) {
  heading("記録を開けませんでした");
  root.append(
    el(
      "p",
      "元のデータは初期化していません。別の画面を閉じて再試行してください。",
    ),
    el("p", e.message),
    button("再試行", () => location.reload()),
  );
}
