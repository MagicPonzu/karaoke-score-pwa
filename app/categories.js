export const categoryOptions = [
  ["", "未分類"],
  ["jpop", "J-pop"],
  ["vocaloid", "ボカロ"],
  ["anime", "アニソン"],
  ["other", "その他"],
];
export const validCategory = (value) =>
  categoryOptions.some(([key]) => key === value);
export const categoryLabel = (value) =>
  categoryOptions.find(([key]) => key === value)?.[1] || "未分類";

export const categoryFilterOptions = [
  ["all", "すべて"],
  ...categoryOptions.map(([value, label]) => [value || "none", label]),
];
export const categoryMatches = (song, value = "all") =>
  value === "all" ||
  (value === "none" ? !song.category : song.category === value);
