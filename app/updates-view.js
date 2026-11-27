import { el, button, section } from "./ui.js";
import { APP_VERSION } from "./version.js";

export function mountUpdateControls(parent, updates, canApply) {
  const status = el("p", "", { role: "status", className: "update-status" });
  status.setAttribute("aria-live", "polite");
  status.setAttribute("aria-atomic", "true");
  const check = button("更新を確認", () => updates.check(), "primary");
  const apply = button(
    "更新を適用",
    () => updates.apply(canApply),
    "",
    (error) => {
      status.textContent = error.message;
    },
  );
  const retry = button("オフライン準備を再試行", () => updates.prepare());
  const preparation = el("p", "", { className: "muted" });
  const box = section(
    el("h2", "本体の準備・更新"),
    el("p", `表示中の本体：${APP_VERSION}`),
    status,
  );
  const actions = el("div", null, { className: "actions" });
  actions.append(check, apply, retry);
  box.append(actions, preparation);
  parent.append(box);
  return updates.subscribe((state) => {
    status.textContent = state.status;
    check.textContent = state.checking ? "更新を確認中…" : "更新を確認";
    check.disabled = state.checking;
    apply.hidden = !state.waiting;
    apply.disabled = !canApply() || state.cleaning;
    retry.disabled = state.preparing;
    preparation.textContent = state.preparation;
  });
}
