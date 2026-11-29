import { el, button, section, fold } from "./ui.js";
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
  const box = section(el("h2", "アプリ"));
  const actions = el("div", null, { className: "actions" });
  actions.append(check, apply);
  box.append(actions, status);
  const photo = fold("写真の読み取りの準備・対処");
  photo.append(
    el("h3", "読み取りが始まらない・準備が終わらない"),
    el(
      "p",
      "インターネットに接続して下のボタンを押すと、必要なファイルを確認し、不足分を取得します。初回は約34 MiBの通信が必要です。保存済みの歌唱記録は変更しません。",
      { className: "muted" },
    ),
  );
  const retry = button("読み取りの準備を確認・修復", () => updates.prepare());
  const preparation = el("p", "", { role: "status", className: "muted" });
  photo.append(
    retry,
    preparation,
    el("h3", "文字や点数を間違える・途中までしか読めない"),
    el(
      "p",
      "ファイルの確認では読み取り精度は変わりません。採点画面の四隅と文字が大きくはっきり写るように撮り直すか、読めた結果を編集してください。読み取りは約10秒で終了します。",
      { className: "muted" },
    ),
    el("h3", "カメラが開かない"),
    el(
      "p",
      "端末の設定でカメラへのアクセスを確認してください。「写真を選ぶ」や手入力でも記録できます。",
      { className: "muted" },
    ),
    el(
      "p",
      "準備を確認しても使えない場合は、上の「新しいバージョンを確認」を試してください。",
      { className: "muted" },
    ),
  );
  box.append(photo);
  parent.append(box);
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
