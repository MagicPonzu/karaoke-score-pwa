import { el, button, section, help, fold } from "./ui.js";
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
  box
    .querySelector("h2")
    .append(
      help(
        "機能の追加や不具合の修正を受け取るときに使います。新しい版があれば「最新版を使う」が表示されます。記録はそのまま残ります。",
        "アプリを新しくする",
      ),
    );
  const actions = el("div", null, { className: "actions" });
  actions.append(check, apply);
  box.append(actions, status);
  const photo = fold("写真の読み取りが使えないとき");
  photo.append(
    el(
      "p",
      "インターネットにつないで、読み取りに必要なファイルを取り直してください。",
      { className: "muted" },
    ),
  );
  const retry = button("読み取り用ファイルを確認", () => updates.prepare());
  const preparation = el("p", "", { role: "status", className: "muted" });
  photo.append(retry, preparation);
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
    preparation.textContent = state.ready
      ? "読み取りを使えます。"
      : state.preparation;
  });
}
