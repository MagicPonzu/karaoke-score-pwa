import { validateBackup } from "./domain.js";

export async function readBackup(file) {
  if (!file) throw Error("バックアップファイルを選んでください。");
  if (file.size > 20 * 1024 * 1024)
    throw Error("20MB以下のバックアップを選んでください。");
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw Error(
      "JSONのバックアップを読み込めませんでした。記録は変更していません。",
    );
  }
  return {
    data: validateBackup(parsed),
    exportedAt: parsed.exportedAt,
    name: file.name || "バックアップ",
  };
}
export const backupRequired = (state) =>
  state.performances.length > 0 &&
  state.settings?.lastUserConfirmedBackupRevision !== state.dataRevision;

export async function attemptRestore(plan, { read, write }) {
  const current = await read();
  if (current.dataRevision !== plan.revision)
    return { status: "changed", current };
  if (backupRequired(current)) return { status: "backup-required", current };
  try {
    return { status: "restored", state: await write(plan.revision, plan.data) };
  } catch (error) {
    if (error.code === "RECORD_CONFLICT")
      return { status: "changed", current: await read() };
    throw error;
  }
}
