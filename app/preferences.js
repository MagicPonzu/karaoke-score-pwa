import { validCategory, normalizeHiddenCategories } from "./categories.js";

export const preferenceDefaults = Object.freeze({
  averageMode: "weighted",
  previousWeight: 80,
  recentCount: 5,
  startTab: "songs",
  historyOrder: "newest",
  defaultCategory: "",
  hiddenCategories: Object.freeze([]),
});

export function preferences(values = {}) {
  const input = values || {};
  const result = { ...preferenceDefaults };
  result.hiddenCategories = normalizeHiddenCategories(input.hiddenCategories);
  if (["simple", "weighted", "recent"].includes(input.averageMode))
    result.averageMode = input.averageMode;
  for (const [name, max] of [
    ["previousWeight", 100],
    ["recentCount", 1000],
  ])
    if (Number.isInteger(input[name]) && input[name] >= 1 && input[name] <= max)
      result[name] = input[name];
  if (["songs", "import", "data", "settings"].includes(input.startTab))
    result.startTab = input.startTab;
  if (["newest", "oldest"].includes(input.historyOrder))
    result.historyOrder = input.historyOrder;
  if (
    validCategory(input.defaultCategory) &&
    !result.hiddenCategories.includes(input.defaultCategory)
  )
    result.defaultCategory = input.defaultCategory;
  return result;
}

export function averageLabel(values) {
  const p = preferences(values);
  if (p.averageMode === "simple") return "単純平均";
  if (p.averageMode === "recent") return `直近${p.recentCount}回の平均`;
  return `加重平均（1回前の重み${p.previousWeight}%）`;
}

export function averageDescription(values) {
  const p = preferences(values);
  const scope = "確認済みの記録が対象です。";
  if (p.averageMode === "simple")
    return "すべての点数を同じ重みで平均します。" + scope;
  if (p.averageMode === "recent")
    return (
      `歌った順に新しい${p.recentCount}回を同じ重みで平均します。${p.recentCount}回未満の曲は、ある分だけで計算します。` +
      scope
    );
  const twoBack = Number((p.previousWeight ** 2 / 100).toFixed(2));
  return (
    `最新を100%、1回前を${p.previousWeight}%、2回前を${twoBack}%として計算します。値を小さくすると最近の点数を強く反映し、100%で単純平均になります。経過日数ではなく歌った順で重みを付けます。` +
    scope
  );
}

export function compareHistory(a, b, order = "newest") {
  if (!a.sungDate || !b.sungDate)
    return (
      Number(!a.sungDate) - Number(!b.sungDate) ||
      (a.id || "").localeCompare(b.id || "")
    );
  const chronological =
    a.sungDate.localeCompare(b.sungDate) ||
    (a.sameDayOrder || 0) - (b.sameDayOrder || 0) ||
    (a.id || "").localeCompare(b.id || "");
  return order === "oldest" ? chronological : -chronological;
}

export function entryCategory(values, record, song) {
  if (song) return song.category || "";
  return record ? "" : preferences(values).defaultCategory;
}
