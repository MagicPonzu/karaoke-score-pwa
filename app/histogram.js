import { el } from "./ui.js";
const ns = "http://www.w3.org/2000/svg";
const node = (tag, attributes = {}, text = null) => {
  const element = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes))
    element.setAttribute(key, String(value));
  if (text !== null) element.textContent = text;
  return element;
};
export const histogramLabel = (bin) =>
  bin.upper === 100
    ? "99点以上100点以下"
    : `${bin.lower}点以上${bin.upper}点未満`;
export function histogramDomain(bins, full = false) {
  const used = bins.filter((bin) => bin.count > 0);
  if (full || !used.length) return { first: 0, last: 100 };
  return {
    first: Math.max(0, used[0].lower - 1),
    last: Math.min(100, used.at(-1).upper + 1),
  };
}
export function frequencyTicks(maxCount) {
  if (maxCount <= 0) return [0, 1];
  const rough = Math.max(1, maxCount / 4),
    magnitude = 10 ** Math.floor(Math.log10(rough));
  const step =
    [1, 2, 5, 10].find((value) => value * magnitude >= rough) * magnitude;
  const top = Math.ceil(maxCount / step) * step;
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
}
export function histogram(
  bins,
  { fullRange = false, onRangeChange = () => {} } = {},
) {
  const figure = el("figure", null, { className: "histogram" });
  figure.setAttribute("aria-label", "点数の分布（1点刻み）");
  const total = bins.reduce((sum, bin) => sum + bin.count, 0);
  if (!total) {
    figure.append(
      el("p", "確認済みの点数がありません。", { className: "muted" }),
    );
    return figure;
  }
  const head = el("div", null, { className: "histogram-controls" });
  const label = el("label", null, { className: "histogram-full" });
  const check = el("input", null, { type: "checkbox", checked: fullRange });
  label.append(check, document.createTextNode("0〜100点を表示"));
  head.append(el("span", "1点刻み", { className: "muted" }), label);
  const graphic = node("svg", {
    viewBox: "0 0 360 260",
    class: "histogram-svg",
    role: "img",
    "aria-label": `点数の分布、1点刻み、合計${total}回`,
  });
  const caption = el("figcaption", "", {
    role: "status",
    className: "histogram-caption",
  });
  const select = el("select", null, { id: "histogram-bin" });
  const selector = el("div", null, { className: "quick-filter" });
  selector.append(el("label", "点数帯", { htmlFor: select.id }), select);
  let selected = bins.reduce(
      (best, bin) => (bin.count > bins[best].count ? bin.lower : best),
      0,
    ),
    bars = [];
  function choose(index) {
    selected = index;
    select.value = String(index);
    bars.forEach((bar, i) =>
      bar?.classList.toggle("is-selected", i === selected),
    );
    caption.textContent = `${histogramLabel(bins[selected])}：${bins[selected].count}回`;
  }
  function draw() {
    graphic.replaceChildren();
    select.replaceChildren();
    bars = [];
    const { first, last } = histogramDomain(bins, check.checked);
    if (selected < first || selected >= last)
      selected = bins.reduce(
        (best, bin) => (bin.count > bins[best].count ? bin.lower : best),
        0,
      );
    const left = 46,
      top = 20,
      width = 304,
      height = 196,
      bottom = top + height,
      slot = width / (last - first);
    const ticks = frequencyTicks(Math.max(...bins.map((bin) => bin.count))),
      ceiling = ticks.at(-1);
    for (const tick of ticks) {
      const y = bottom - (tick / ceiling) * height;
      graphic.append(
        node("line", {
          x1: left,
          y1: y,
          x2: left + width,
          y2: y,
          class: "histogram-grid",
        }),
        node(
          "text",
          {
            x: left - 6,
            y: y + 4,
            "text-anchor": "end",
            class: "histogram-tick",
          },
          tick >= 10000 ? `${tick / 10000}万` : tick.toLocaleString("ja-JP"),
        ),
      );
    }
    graphic.append(
      node("text", { x: left, y: 12, class: "histogram-tick" }, "回数"),
    );
    for (let i = first; i < last; i++) {
      const bin = bins[i],
        barHeight = (bin.count / ceiling) * height;
      const bar = node("rect", {
        x: left + (i - first) * slot + 0.3,
        y: bottom - barHeight,
        width: Math.max(0.2, slot - 0.6),
        height: barHeight,
        class: "histogram-bar",
      });
      const title = node("title", {}, `${histogramLabel(bin)}：${bin.count}回`);
      bar.append(title);
      bar.onclick = () => choose(i);
      graphic.append(bar);
      bars[i] = bar;
      select.append(
        el("option", `${histogramLabel(bin)}（${bin.count}回）`, {
          value: String(i),
        }),
      );
    }
    const step =
      [1, 2, 5, 10, 20].find((value) => value >= (last - first) / 6) || 20;
    const marks = [
      first,
      ...Array.from({ length: 101 }, (_, i) => i).filter(
        (i) => i > first && i < last && i % step === 0,
      ),
      last,
    ];
    for (const mark of marks) {
      if (
        mark !== first &&
        mark !== last &&
        (mark - first < step * 0.55 || last - mark < step * 0.55)
      )
        continue;
      const x = left + ((mark - first) / (last - first)) * width;
      graphic.append(
        node("line", {
          x1: x,
          y1: bottom,
          x2: x,
          y2: bottom + 4,
          class: "histogram-axis",
        }),
        node(
          "text",
          {
            x,
            y: bottom + 19,
            "text-anchor":
              mark === last ? "end" : mark === first ? "start" : "middle",
            class: "histogram-tick",
          },
          String(mark),
        ),
      );
    }
    graphic.append(
      node("line", {
        x1: left,
        y1: bottom,
        x2: left + width,
        y2: bottom,
        class: "histogram-axis",
      }),
      node(
        "text",
        {
          x: left + width,
          y: 255,
          "text-anchor": "end",
          class: "histogram-tick",
        },
        "点数",
      ),
    );
    choose(selected);
  }
  select.onchange = () => choose(Number(select.value));
  check.onchange = () => {
    onRangeChange(check.checked);
    draw();
  };
  figure.append(head, graphic, caption, selector);
  draw();
  return figure;
}
