import { el } from "./ui.js";

const palette = [
  "#2563eb",
  "#f59e0b",
  "#10b981",
  "#8b5cf6",
  "#ec4899",
  "#0891b2",
  "#e85935",
  "#64748b",
];
const ns = "http://www.w3.org/2000/svg";
const svgNode = (tag, attributes = {}) => {
  const node = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes))
    node.setAttribute(key, String(value));
  return node;
};
const percent = (value, amount = 0) =>
  amount > 0 && value === 0
    ? "0.1%未満"
    : value.toFixed(1).replace(/\.0$/, "") + "%";
const count = (value) => value.toLocaleString("ja-JP") + "回";

// Round each share independently so equal counts always show equal shares.
export function pieData(items, limit = 8) {
  const entries = items.map((item, index) => {
    if (!Number.isSafeInteger(item.count) || item.count < 0)
      throw Error("円グラフの回数が不正です。");
    return {
      ...item,
      color: item.color || palette[index % palette.length],
      percentage: 0,
    };
  });
  const total = entries.reduce((sum, item) => sum + item.count, 0);
  if (!Number.isSafeInteger(total)) throw Error("円グラフの合計が不正です。");
  if (total)
    entries.forEach((item) => {
      item.percentage = Number(((item.count / total) * 100).toFixed(1));
    });
  const size = Math.max(2, Math.min(palette.length, Math.floor(limit) || 8));
  let display = entries;
  if (entries.length > size) {
    const members = entries.slice(size - 1);
    display = [
      ...entries.slice(0, size - 1),
      {
        label: `その他（${members.length}組）`,
        count: members.reduce((sum, item) => sum + item.count, 0),
        percentage: total
          ? Number(
              (
                (members.reduce((sum, item) => sum + item.count, 0) / total) *
                100
              ).toFixed(1),
            )
          : 0,
        color: palette[size - 1],
        members,
      },
    ];
  }
  let start = 0;
  const segments = display.map((item) => {
    const end = total ? start + item.count / total : 0;
    const segment = { ...item, start, end };
    start = end;
    return segment;
  });
  return { total, segments };
}

export function sectorPath(start, end) {
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end > 1 + 1e-10 ||
    end <= start
  )
    return "";
  const point = (fraction) => {
    const angle = fraction * Math.PI * 2 - Math.PI / 2;
    return [100 + 88 * Math.cos(angle), 100 + 88 * Math.sin(angle)]
      .map((value) => Number(value.toFixed(6)))
      .join(" ");
  };
  if (end - start >= 1 - 1e-10)
    return "M 100 100 L 100 12 A 88 88 0 1 1 100 188 A 88 88 0 1 1 100 12 Z";
  return `M 100 100 L ${point(start)} A 88 88 0 ${end - start > 0.5 ? 1 : 0} 1 ${point(end)} Z`;
}

export function pieChart(
  title,
  items,
  { limit = 8, emptyText = "表示できる記録がありません。" } = {},
) {
  const data = pieData(items, limit);
  const figure = el("figure", null, { className: "pie-chart" });
  figure.setAttribute("aria-label", title);
  if (!data.total) {
    figure.append(el("p", emptyText, { className: "muted" }));
    return figure;
  }
  const layout = el("div", null, { className: "pie-layout" });
  const visual = el("div", null, { className: "pie-visual" });
  const graphic = svgNode("svg", {
    viewBox: "0 0 200 200",
    class: "pie-svg",
    role: "img",
    "aria-label": `${title}、合計${count(data.total)}`,
  });
  const legend = el("div", null, { className: "pie-legend", role: "list" });
  const caption = el("figcaption", `合計 ${count(data.total)}`, {
    className: "pie-caption",
    role: "status",
  });
  const paths = [],
    buttons = [];
  let selected = -1;
  function select(index) {
    selected = selected === index ? -1 : index;
    paths.forEach((path, i) => {
      path?.classList.toggle("is-muted", selected >= 0 && i !== selected);
      path?.classList.toggle("is-selected", i === selected);
    });
    buttons.forEach((button, i) => {
      button.classList.toggle("is-selected", i === selected);
      button.setAttribute("aria-pressed", String(i === selected));
    });
    const item = data.segments[selected];
    caption.textContent = item
      ? `${item.label}　${count(item.count)}（${percent(item.percentage, item.count)}）`
      : `合計 ${count(data.total)}`;
  }
  data.segments.forEach((item, index) => {
    if (item.count) {
      const path = svgNode("path", {
        d: sectorPath(item.start, item.end),
        fill: item.color,
        class: "pie-slice",
      });
      const tip = svgNode("title");
      tip.textContent = `${item.label} ${count(item.count)} ${percent(item.percentage, item.count)}`;
      path.append(tip);
      path.onclick = () => select(index);
      graphic.append(path);
      paths[index] = path;
    }
    const entry = el("div", null, { role: "listitem" });
    const button = el("button", null, {
      type: "button",
      className: "pie-legend-button",
      disabled: !item.count,
    });
    button.setAttribute("aria-pressed", "false");
    button.setAttribute(
      "aria-label",
      `${item.label} ${count(item.count)} ${percent(item.percentage, item.count)}`,
    );
    const key = svgNode("svg", {
      viewBox: "0 0 12 12",
      class: "pie-key",
      "aria-hidden": "true",
    });
    key.append(svgNode("circle", { cx: 6, cy: 6, r: 5, fill: item.color }));
    const values = el("span", null, { className: "pie-values" });
    values.append(
      el("strong", count(item.count)),
      el("small", percent(item.percentage, item.count)),
    );
    button.append(
      key,
      el("span", item.label, { className: "pie-label" }),
      values,
    );
    button.onclick = () => select(index);
    buttons.push(button);
    entry.append(button);
    if (item.members) {
      const members = el("details", null, { className: "pie-members" });
      members.append(el("summary", "内訳を見る"));
      for (const member of item.members) {
        const row = el("div", null, { className: "pie-member" });
        row.append(
          el("span", member.label),
          el(
            "span",
            `${count(member.count)}（${percent(member.percentage, member.count)}）`,
          ),
        );
        members.append(row);
      }
      entry.append(members);
    }
    legend.append(entry);
  });
  visual.append(graphic, caption);
  layout.append(visual, legend);
  figure.append(layout);
  return figure;
}
