import { el, fold } from "./ui.js";
import { categoryOptions, selectableCategories } from "./categories.js";
import {
  preferences,
  averageLabel,
  averageDescription,
} from "./preferences.js";

export function mountPreferences(parent, values, { onSave, onDirty }) {
  const current = preferences(values);
  const dirty = new Set();
  let saving = false;
  const group = (title) => {
    const box = fold(title);
    box.className = "fold settings-group";
    const caption = el("small", "", { className: "setting-value" });
    box.children[0].append(caption);
    const form = el("form");
    box.append(form);
    parent.append(box);
    return { box, form, caption };
  };
  const averageGroup = group("平均点の計算方法");
  const categoryGroup = group("カテゴリの表示・初期設定");
  const select = (form, id, label, options, value) => {
    const input = el("select", null, { id });
    for (const [key, title] of options)
      input.append(el("option", title, { value: key }));
    input.value = value;
    form.append(el("label", label, { htmlFor: id }), input);
    return input;
  };
  const mode = select(
    averageGroup.form,
    "average-mode",
    "計算方法",
    [
      ["simple", "単純平均"],
      ["weighted", "加重平均"],
      ["recent", "最近の記録で平均"],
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
    el("label", "1回前の重み（%）", { htmlFor: weight.id }),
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
  recentBox.append(el("label", "使う回数", { htmlFor: recent.id }), recent);
  const explanation = el("p", "", {
    id: "average-explanation",
    className: "muted average-explanation",
  });
  weight.setAttribute("aria-describedby", explanation.id);
  averageGroup.form.append(weightBox, recentBox, explanation);

  const category = select(
    categoryGroup.form,
    "default-category",
    "手入力の初期カテゴリ",
    selectableCategories(current),
    current.defaultCategory,
  );
  const choices = el("fieldset", null, { className: "category-options" });
  choices.append(el("legend", "表示するカテゴリ"));
  const unclassified = el("label");
  unclassified.append(
    el("input", null, { type: "checkbox", checked: true, disabled: true }),
    el("span", "未分類"),
  );
  choices.append(unclassified);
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
      choices.append(wrapper);
      return { value, input };
    });
  const showAll = el("button", "すべて表示", { type: "button" });
  const hideAll = el("button", "すべて非表示", { type: "button" });
  const categoryActions = el("div", null, { className: "actions" });
  categoryActions.append(showAll, hideAll);
  categoryGroup.form.append(choices, categoryActions);
  const hiddenCategories = () =>
    categoryToggles
      .filter(({ input }) => !input.checked)
      .map(({ value }) => value);
  const averageValues = () => ({
    averageMode: mode.value,
    previousWeight: Number(weight.value),
    recentCount: Number(recent.value),
  });
  const paintAverage = () => {
    weightBox.hidden = weight.disabled = mode.value !== "weighted";
    recentBox.hidden = recent.disabled = mode.value !== "recent";
    const valid =
      (weight.disabled || weight.checkValidity()) &&
      (recent.disabled || recent.checkValidity());
    explanation.textContent = valid
      ? averageDescription(averageValues())
      : mode.value === "weighted"
        ? "1〜100の整数で入力"
        : "1〜1000の整数で入力";
    explanation.hidden = !explanation.textContent;
  };
  const paintCategory = () => {
    const hidden = hiddenCategories(),
      selected = category.value;
    category.replaceChildren();
    for (const [value, label] of selectableCategories({
      hiddenCategories: hidden,
    }))
      category.append(el("option", label, { value }));
    category.value = hidden.includes(selected) ? "" : selected;
  };
  const paintCaptions = () => {
    averageGroup.caption.textContent =
      averageLabel(averageValues()) + (dirty.has("average") ? "・未保存" : "");
    const count = categoryToggles.length - hiddenCategories().length;
    categoryGroup.caption.textContent =
      (count ? `${count}種類` : "未分類のみ") +
      (dirty.has("category") ? "・未保存" : "");
  };
  const changed = (kind) => {
    dirty.add(kind);
    const feedback = kind === "average" ? averageFeedback : categoryFeedback;
    feedback.status.textContent = "未保存";
    feedback.error.textContent = "";
    onDirty(true);
    if (kind === "average") paintAverage();
    else paintCategory();
    paintCaptions();
  };
  const validNumber = (input, max, fallback) => {
    const value = Number(input.value);
    return Number.isInteger(value) && value >= 1 && value <= max
      ? value
      : fallback;
  };
  const saveControl = (group, kind, readValues) => {
    const status = el("p", "", { role: "status", className: "muted" });
    const error = el("p", "", { role: "alert", className: "error" });
    const submit = el("button", "保存", {
      type: "submit",
      className: "primary",
    });
    group.form.append(submit, status, error);
    group.form.oninput = group.form.onchange = () => changed(kind);
    group.form.onsubmit = async (event) => {
      event.preventDefault();
      if (saving || !group.form.reportValidity()) return;
      saving = true;
      const patch = readValues();
      controls.forEach((input) => {
        input.disabled = true;
      });
      error.textContent = "";
      status.textContent = "保存中…";
      try {
        await onSave(patch);
        Object.assign(current, patch);
        dirty.delete(kind);
        onDirty(dirty.size > 0);
        if (kind === "average") {
          weight.value = String(current.previousWeight);
          recent.value = String(current.recentCount);
        }
        status.textContent = "保存しました";
      } catch (failure) {
        status.textContent = "未保存";
        error.textContent = failure.message;
      } finally {
        saving = false;
        controls.forEach((input) => {
          input.disabled = false;
        });
        paintAverage();
        paintCaptions();
      }
    };
    return { status, error, submit };
  };
  const averageFeedback = saveControl(averageGroup, "average", () => ({
    averageMode: mode.value,
    previousWeight: validNumber(weight, 100, current.previousWeight),
    recentCount: validNumber(recent, 1000, current.recentCount),
  }));
  const categoryFeedback = saveControl(categoryGroup, "category", () => ({
    defaultCategory: category.value,
    hiddenCategories: hiddenCategories(),
  }));
  for (const [control, checked] of [
    [showAll, true],
    [hideAll, false],
  ])
    control.onclick = () => {
      if (saving) return;
      categoryToggles.forEach(({ input }) => {
        input.checked = checked;
      });
      changed("category");
    };
  const controls = [
    mode,
    weight,
    recent,
    category,
    averageFeedback.submit,
    categoryFeedback.submit,
    showAll,
    hideAll,
    ...categoryToggles.map(({ input }) => input),
  ];
  paintAverage();
  paintCaptions();
}

export function usageGuide() {
  const guide = fold("このアプリの使い方・注意点");
  guide.className = "fold settings-group app-guide";
  for (const [title, paragraphs] of [
    [
      "写真読み取り（β版）",
      [
        "撮影すると撮影日が入り、写真を選ぶと採点画面の日付を読み取ります。約10秒で終了するので、写真と見比べて修正してください。読めない項目は手入力できます。",
      ],
    ],
    [
      "保存場所と仕組み",
      [
        "記録と設定は、開いたブラウザーに保存します。端末間での自動同期はありません。同じ端末でも、Safariとホーム画面から開いた場合で記録が分かれることがあります。",
      ],
    ],
    [
      "バックアップと復元",
      [
        "端末の故障・紛失やブラウザーのデータ削除で記録が消えると、開発者側では復旧できません。「記録の保存・復元」からファイルをダウンロードし、保存先を確認してください。",
        "バックアップには曲と歌唱記録が入り、写真と端末設定は含みません。「追加」は今の記録を残し、「復元」はすべて置き換えます。復元前に今の記録も保存してください。",
      ],
    ],
    [
      "通信とプライバシー",
      [
        "写真の読み取りと集計は端末内で行います。アプリに元の写真は保存しません。利用状況の計測には曲名・点数・写真を送りません。共有端末とバックアップの取り扱いには注意してください。",
        "アプリの取得時には配信元にIPアドレスなどが伝わります。クラウド上の写真を開くときやクラウドにバックアップを保存するときは、そのサービスと通信します。",
      ],
    ],
    [
      "オフラインと更新",
      [
        "準備済みならオフラインで使えます。初回・再取得・更新には通信が必要です。新しい版は入力や保存が終わってから自動で反映されます。",
        "「一時ファイルを整理」で削除するのは、更新前の古いアプリファイルです。",
      ],
    ],
  ]) {
    guide.append(el("h3", title));
    for (const paragraph of paragraphs) guide.append(el("p", paragraph));
  }
  guide.append(el("h3", "クレジット"), el("p", "制作：早川航太"));
  return guide;
}
