export const categoryOptions = [
  ["", "未分類"],
  ["jpop", "J-pop"],
  ["vocaloid", "ボカロ"],
  ["anime", "アニソン"],
  ["western", "洋楽"],
  ["kpop", "K-POP"],
  ["enka", "演歌"],
  ["kayokyoku", "歌謡曲"],
  ["vtuber", "VTuber"],
  ["game", "ゲーム"],
  ["tokusatsu", "特撮"],
  ["douyo", "童謡・唱歌"],
  ["musical", "ミュージカル"],
  ["medley", "メドレー"],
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

export function normalizeHiddenCategories(values) {
  const hidden = new Set(Array.isArray(values) ? values : []);
  return categoryOptions
    .map(([value]) => value)
    .filter((value) => value && hidden.has(value));
}

// Keep assigned values available when editing or filtering existing songs.
export function selectableCategories(settings = {}, keep = []) {
  const hidden = new Set(normalizeHiddenCategories(settings?.hiddenCategories));
  return categoryOptions.filter(
    ([value]) => !hidden.has(value) || keep.includes(value),
  );
}

export function selectableCategoryFilters(
  settings,
  songs = [],
  current = "all",
) {
  return [
    ["all", "すべて"],
    ...selectableCategories(settings, [
      ...songs.map((song) => song.category || ""),
      current === "none" ? "" : current,
    ]).map(([value, label]) => [value || "none", label]),
  ];
}
