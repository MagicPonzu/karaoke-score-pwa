import { el, button, fold } from "./ui.js";
export function mountUpdateControls(parent, updates, canApply) {
  let requested = false;
  const status = el("p", "", {
    role: "status",
    className: "update-status",
    hidden: true,
  });
  status.setAttribute("aria-live", "polite");
  status.setAttribute("aria-atomic", "true");
  const check = button("新しいバージョンを確認", () => {
    requested = true;
    return updates.check();
  });
  const apply = button(
    "最新版を使う",
    () => updates.apply(canApply),
    "primary",
    (error) => {
      status.hidden = false;
      status.textContent = error.message;
    },
  );
  const box = fold("アプリの更新");
  box.className = "fold settings-group";
  const actions = el("div", null, { className: "actions" });
  actions.append(check, apply);
  box.append(actions, status);
  const photo = fold("写真読み取りのトラブル対処");
  photo.className = "fold settings-group";
  photo.append(
    el("h3", "読み取りの開始エラー"),
    el("p", "通信が必要です（初回約34 MiB）。", { className: "muted" }),
  );
  const retry = button("読み取りの準備を確認・修復", () => updates.prepare());
  const preparation = el("p", "", { role: "status", className: "muted" });
  photo.append(
    retry,
    preparation,
    el("h3", "読み取り内容の修正"),
    el("p", "画面を大きく撮り直すか、結果を編集。", { className: "muted" }),
    el("h3", "カメラの起動エラー"),
    el("p", "端末のカメラ設定を確認。「写真を選ぶ」でも登録できます。", {
      className: "muted",
    }),
  );
  parent.append(box, photo);
  return updates.subscribe((state) => {
    status.textContent = state.status;
    status.hidden =
      !requested &&
      !state.waiting &&
      !state.checking &&
      !state.installing &&
      !/失敗|できません|切れ|エラー/.test(state.status);
    check.textContent = state.checking
      ? "確認しています…"
      : "新しいバージョンを確認";
    check.disabled = state.checking;
    apply.hidden = !state.waiting;
    apply.disabled = !canApply() || state.cleaning;
    retry.disabled = state.preparing;
    retry.textContent = state.preparing
      ? "準備を確認しています…"
      : "読み取りの準備を確認・修復";
    preparation.textContent =
      state.preparation || (state.ready ? "読み取りを使えます。" : "");
  });
}
