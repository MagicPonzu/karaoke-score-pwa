import { el, button, section } from "./ui.js";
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
        ? "この環境では保存容量を取得できません。"
        : "このサイトの使用量（概算）：" +
          mib(info.usage) +
          (info.quota === null ? "" : " ／ 利用できる上限：" + mib(info.quota));
    retention.textContent =
      info.persisted === true
        ? "端末からデータ保持を許可されています。バックアップも続けてください。"
        : "端末の判断で記録が消える場合があります。手動バックアップを保存してください。";
    hold.hidden = !info.canRequest || info.persisted === true;
  };
  const hold = button(
    "記録を消えにくくする",
    async () => {
      const result = await requestRetention();
      if (closed) return;
      status.textContent = result.granted
        ? "保持の依頼が許可されました。保存の保証ではないため、バックアップも続けてください。"
        : result.supported
          ? "保持は許可されませんでした。通常の保存と手動バックアップは引き続き使えます。"
          : "この環境では保持を依頼できません。手動バックアップをご利用ください。";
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
  const box = section(
    el("h2", "端末の保存容量"),
    usage,
    retention,
    el(
      "p",
      "「一時ファイルを整理」は、更新前の古いアプリファイルが残っているときに使います。使用中のファイルと歌唱記録は残り、整理できる古いファイルがなければ何も変わりません。",
    ),
    clean,
    el(
      "p",
      "「記録を消えにくくする」は、端末へ保存領域の保持を依頼します。対応する環境でだけ表示され、許可やデータの保持を保証するものではありません。大切な記録は「記録をファイルに保存」からバックアップしてください。",
      { className: "muted" },
    ),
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
