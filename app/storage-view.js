import { el, button } from "./ui.js";
import { storageInfo, requestRetention } from "./storage.js";
const mib = (bytes) => (bytes / 1024 / 1024).toFixed(1) + " MiB";

export function mountStorageControls(parent, updates) {
  let closed = false;
  const usage = el("p", "使用容量を確認しています。");
  const retention = el("p");
  const status = el("p", "", { role: "status" });
  status.setAttribute("aria-live", "polite");
  const updateInfo = async () => {
    const info = await storageInfo();
    if (closed) return;
    usage.textContent =
      info.usage === null
        ? "容量を確認できません。"
        : "使用量：" +
          mib(info.usage) +
          (info.quota === null ? "" : " ／ 上限：" + mib(info.quota));
    retention.textContent =
      info.persisted === true
        ? "データ保持：許可済み"
        : info.persisted === false
          ? "データ保持：未許可"
          : "";
    hold.hidden = !info.canRequest || info.persisted === true;
  };
  const hold = button(
    "記録を消えにくくする",
    async () => {
      const result = await requestRetention();
      if (closed) return;
      status.textContent = result.granted
        ? "保持が許可されました。バックアップも保存してください。"
        : result.supported
          ? "保持は許可されませんでした。"
          : "この環境では保持を依頼できません。";
      await updateInfo();
    },
    "",
    (error) => {
      status.textContent = error.message;
    },
  );
  const clean = button(
    "一時ファイルを整理",
    async () => {
      const result = await updates.cleanAssets();
      status.textContent = result.message;
      await updateInfo();
    },
    "",
    (error) => {
      status.textContent = error.message;
    },
  );
  const box = el("div");
  box.append(
    usage,
    retention,
    el("p", "更新前の古いファイルだけを削除します。"),
    clean,
    el("p", "端末へ保持を依頼します。バックアップも保存してください。", {
      className: "muted",
    }),
    hold,
    button("使用容量を確認", updateInfo),
    status,
  );
  parent.append(box);
  const unsubscribe = updates.subscribe((state) => {
    clean.disabled = state.cleaning || state.installing || state.waiting;
  });
  updateInfo();
  return () => {
    closed = true;
    unsubscribe();
  };
}
