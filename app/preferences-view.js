import { el, section, fold } from "./ui.js";
import { categoryOptions, selectableCategories } from "./categories.js";
import { preferences, averageDescription } from "./preferences.js";
import { average } from "./domain.js";

export function mountPreferences(parent, values, { onSave, onDirty }) {
  const current = preferences(values);
  const box = section(el("h2", "自分向けの設定"));
  const form = el("form");
  const select = (id, label, options, value) => {
    const input = el("select", null, { id });
    for (const [key, title] of options)
      input.append(el("option", title, { value: key }));
    input.value = value;
    form.append(el("label", label, { htmlFor: id }), input);
    return input;
  };
  const mode = select(
    "average-mode",
    "曲一覧の平均点",
    [
      ["simple", "単純平均"],
      ["weighted", "加重平均（新しい歌唱を重くする）"],
      ["recent", "直近n回の単純平均"],
    ],
    current.averageMode,
  );
  const weightBox = el("div");
  const weight = el("input", null, {
    id: "previous-weight",
    type: "number",
    min: "1",
    max: "100",
    step: "1",
    required: true,
    inputMode: "numeric",
    value: String(current.previousWeight),
  });
  weightBox.append(
    el("label", "1回前の重み（1〜100%）", { htmlFor: weight.id }),
    weight,
  );
  const recentBox = el("div");
  const recent = el("input", null, {
    id: "recent-count",
    type: "number",
    min: "1",
    max: "1000",
    step: "1",
    required: true,
    inputMode: "numeric",
    value: String(current.recentCount),
  });
  recentBox.append(
    el("label", "直近何回で平均するか（1〜1000回）", { htmlFor: recent.id }),
    recent,
  );
  const explanation = el("p", "", {
    id: "average-explanation",
    className: "muted",
  });
  const example = el("p", "", {
    className: "preference-example",
    role: "status",
  });
  for (const input of [mode, weight, recent])
    input.setAttribute("aria-describedby", explanation.id);
  form.append(
    weightBox,
    recentBox,
    explanation,
    example,
    el(
      "p",
      "曲一覧・曲詳細の平均と、曲一覧の点数順に反映します。データ画面は確認済み記録の単純平均です。",
      { className: "muted" },
    ),
  );
  const start = select(
    "start-tab",
    "起動時に開く画面",
    [
      ["songs", "曲一覧"],
      ["import", "記録する"],
      ["data", "データ"],
      ["settings", "設定"],
    ],
    current.startTab,
  );
  const history = select(
    "history-order",
    "歌唱履歴の表示順",
    [
      ["newest", "新しい順"],
      ["oldest", "古い順"],
    ],
    current.historyOrder,
  );
  form.append(
    el(
      "p",
      "履歴の表示順だけを変えます。平均の計算や推移グラフは歌った順で扱います。",
      { className: "muted" },
    ),
  );
  const categoryFold = fold("表示する曲カテゴリ");
  const categoryChoices = el("fieldset", null, {
    className: "category-options",
  });
  categoryChoices.append(el("legend", "プルダウンに表示するカテゴリ"));
  const categoryToggles = categoryOptions
    .filter(([value]) => value)
    .map(([value, label]) => {
      const input = el("input", null, {
        type: "checkbox",
        id: "category-visible-" + value,
        checked: !current.hiddenCategories.includes(value),
      });
      const wrapper = el("label", null, { htmlFor: input.id });
      wrapper.append(input, el("span", label));
      categoryChoices.append(wrapper);
      return { value, input };
    });
  const showAll = el("button", "すべて表示", { type: "button" });
  const hideAll = el("button", "すべて非表示", { type: "button" });
  for (const [control, checked] of [
    [showAll, true],
    [hideAll, false],
  ])
    control.onclick = () => {
      categoryToggles.forEach(({ input }) => {
        input.checked = checked;
      });
      changed();
    };
  const categoryActions = el("div", null, { className: "actions" });
  categoryActions.append(showAll, hideAll);
  categoryFold.append(
    el(
      "p",
      "使うカテゴリにチェックを付けてください。「未分類」は常に表示します。非表示にしても記録の分類は残り、設定済みのカテゴリは編集・絞り込みで選べます。",
      { className: "muted" },
    ),
    categoryChoices,
    categoryActions,
  );
  form.append(categoryFold);
  const category = select(
    "default-category",
    "新しい曲を手入力するときのカテゴリ",
    selectableCategories(current),
    current.defaultCategory,
  );
  form.append(
    el(
      "p",
      "登録済みの曲を選ぶと、その曲のカテゴリを使います。写真からの記録や、既存の記録には適用しません。初期カテゴリを非表示にすると、初期値は未分類になります。",
      { className: "muted" },
    ),
  );
  const status = el("p", "", { role: "status", className: "muted" });
  const error = el("p", "", { role: "alert", className: "error" });
  const submit = el("button", "設定を保存", {
    type: "submit",
    className: "primary",
  });
  const averageValues = () => ({
    averageMode: mode.value,
    previousWeight: Number(weight.value),
    recentCount: Number(recent.value),
  });
  const hiddenCategories = () =>
    categoryToggles
      .filter(({ input }) => !input.checked)
      .map(({ value }) => value);
  const paint = () => {
    const hidden = hiddenCategories();
    const selectedCategory = category.value;
    category.replaceChildren();
    for (const [value, label] of selectableCategories({
      hiddenCategories: hidden,
    }))
      category.append(el("option", label, { value }));
    category.value = hidden.includes(selectedCategory) ? "" : selectedCategory;
    categoryFold.children[0].textContent = `表示する曲カテゴリ（${categoryToggles.length - hidden.length}/${categoryToggles.length}）`;
    weightBox.hidden = weight.disabled = mode.value !== "weighted";
    recentBox.hidden = recent.disabled = mode.value !== "recent";
    const valid =
      (weight.disabled || weight.checkValidity()) &&
      (recent.disabled || recent.checkValidity());
    if (!valid) {
      explanation.textContent =
        mode.value === "weighted"
          ? "重みは1〜100の整数で指定してください。"
          : "回数は1〜1000の整数で指定してください。";
      example.textContent = "";
      return;
    }
    explanation.textContent = averageDescription(averageValues());
    const records = [80, 90, 100].map((score, i) => ({
      id: String(i),
      status: "confirmed",
      scoreMilli: score * 1000,
      sungDate: "2025-01-01",
      sameDayOrder: i + 1,
    }));
    example.textContent = `例：古い順に80・90・100点なら ${average(records, averageValues()).toFixed(3)}点`;
  };
  const changed = () => {
    status.textContent = "変更はまだ保存していません。";
    error.textContent = "";
    onDirty(true);
    paint();
  };
  form.oninput = changed;
  form.onchange = changed;
  let saving = false;
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (saving || !form.reportValidity()) return;
    saving = true;
    const validNumber = (input, max, fallback) => {
      const value = Number(input.value);
      return Number.isInteger(value) && value >= 1 && value <= max
        ? value
        : fallback;
    };
    const saved = {
      ...averageValues(),
      previousWeight: validNumber(weight, 100, current.previousWeight),
      recentCount: validNumber(recent, 1000, current.recentCount),
      startTab: start.value,
      historyOrder: history.value,
      defaultCategory: category.value,
      hiddenCategories: hiddenCategories(),
    };
    const controls = [
      mode,
      weight,
      recent,
      start,
      history,
      category,
      submit,
      showAll,
      hideAll,
      ...categoryToggles.map(({ input }) => input),
    ];
    controls.forEach((input) => {
      input.disabled = true;
    });
    error.textContent = "";
    status.textContent = "保存しています…";
    try {
      await onSave(preferences(saved));
      Object.assign(current, preferences(saved));
      weight.value = String(current.previousWeight);
      recent.value = String(current.recentCount);
      onDirty(false);
      status.textContent = "設定を保存しました。";
    } catch (failure) {
      status.textContent = "変更はまだ保存していません。";
      error.textContent = failure.message;
    } finally {
      saving = false;
      controls.forEach((input) => {
        input.disabled = false;
      });
      paint();
    }
  };
  form.append(submit, status, error);
  box.append(
    el(
      "p",
      "この端末に保存されます。記録のバックアップファイルには含まれません。",
      { className: "muted" },
    ),
    form,
  );
  parent.append(box);
  paint();
}
