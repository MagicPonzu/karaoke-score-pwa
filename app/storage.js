import { withTimeout } from "./updates.js";

export function storageMessage(error) {
  if (error?.name === "QuotaExceededError")
    return "保存容量が足りないため記録を保存できませんでした。入力内容を残しています。バックアップと端末の空き容量を確認してから再試行してください。";
  if (
    ["SecurityError", "InvalidStateError", "NotAllowedError"].includes(
      error?.name,
    )
  )
    return "この環境では端末内の記録を利用できません。通常のブラウザーで開き、保存設定を確認してください。記録は初期化していません。";
  return (
    error?.message ||
    "保存できませんでした。入力内容を確認して再試行してください。"
  );
}
export async function storageInfo(storage = globalThis.navigator?.storage) {
  const info = {
    usage: null,
    quota: null,
    persisted: null,
    canRequest: !!storage?.persist,
  };
  if (!storage) return info;
  const results = await Promise.allSettled([
    storage.estimate
      ? withTimeout(
          Promise.resolve().then(() => storage.estimate()),
          3000,
          "容量を確認できませんでした。",
        )
      : null,
    storage.persisted
      ? withTimeout(
          Promise.resolve().then(() => storage.persisted()),
          3000,
          "保持状態を確認できませんでした。",
        )
      : null,
  ]);
  const estimate = results[0].status === "fulfilled" ? results[0].value : null;
  if (Number.isFinite(estimate?.usage)) info.usage = estimate.usage;
  if (Number.isFinite(estimate?.quota)) info.quota = estimate.quota;
  if (
    results[1].status === "fulfilled" &&
    typeof results[1].value === "boolean"
  )
    info.persisted = results[1].value;
  return info;
}
export async function requestRetention(
  storage = globalThis.navigator?.storage,
) {
  if (!storage?.persist) return { supported: false, granted: false };
  const granted = await withTimeout(
    storage.persist(),
    15000,
    "保持の依頼が終わりませんでした。もう一度確認してください。",
  );
  return { supported: true, granted: granted === true };
}
