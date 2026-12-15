import { validCategory, normalizeHiddenCategories } from "./categories.js";

export const scoreBinWidths = Object.freeze([1000, 500, 100]);

export const preferenceDefaults = Object.freeze({
  averageMode: "weighted",
  previousWeight: 80,
  recentCount: 5,
  defaultCategory: "",
  hiddenCategories: Object.freeze([]),
  scoreBinWidth: 500,
});

export function preferences(values = {}) {
  const input = values || {};
  const result = { ...preferenceDefaults };
  if (scoreBinWidths.includes(input.scoreBinWidth))
    result.scoreBinWidth = input.scoreBinWidth;
  result.hiddenCategories = normalizeHiddenCategories(input.hiddenCategories);
  if (["simple", "weighted", "recent"].includes(input.averageMode))
    result.averageMode = input.averageMode;
  for (const [name, max] of [
    ["previousWeight", 100],
    ["recentCount", 1000],
  ])
    if (Number.isInteger(input[name]) && input[name] >= 1 && input[name] <= max)
      result[name] = input[name];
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
  if (p.averageMode === "recent") return `最近${p.recentCount}回の平均`;
  return "加重平均";
}

export function averageNote(values) {
  const p = preferences(values);
  return p.averageMode === "weighted" ? `1回前の重み ${p.previousWeight}%` : "";
}

export function averageDescription(values) {
  const p = preferences(values);
  if (p.averageMode !== "weighted") return "";
  const twoBack = Number((p.previousWeight ** 2 / 100).toFixed(2));
  return `最新100% → 1回前${p.previousWeight}% → 2回前${twoBack}%\n小さいほど最近の点数を重視。`;
}

export function compareAddedOrder(a, b) {
  if (a.addedOrder !== undefined || b.addedOrder !== undefined)
    return (b.addedOrder ?? 0) - (a.addedOrder ?? 0);
  return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
}

export function compareSingingRecency(a, b) {
  return (
    (b.sungDate || "").localeCompare(a.sungDate || "") ||
    compareAddedOrder(a, b)
  );
}

// Used within one song, where an explicitly corrected same-day order applies.
export function compareHistory(a, b) {
  return (
    (b.sungDate || "").localeCompare(a.sungDate || "") ||
    (b.sameDayOrder || 0) - (a.sameDayOrder || 0) ||
    compareAddedOrder(a, b) ||
    (b.id || "").localeCompare(a.id || "")
  );
}

export function entryCategory(values, record, song) {
  if (song) return song.category || "";
  return record ? "" : preferences(values).defaultCategory;
}
