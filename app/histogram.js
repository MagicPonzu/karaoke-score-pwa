import { el } from "./ui.js";
import { scoreBinWidths } from "./preferences.js";
const ns = "http://www.w3.org/2000/svg";
const node = (tag, attributes = {}, text = null) => {
  const element = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes))
    element.setAttribute(key, String(value));
  if (text !== null) element.textContent = text;
  return element;
};
const binWidthLabel = (width) => `${width / 1000}点刻み`;
export function histogramLabel(bin, binWidth = 1000) {
  if (bin.lower === 100) return "100点";
  if (binWidth === 1000) return `${bin.lower}点台`;
  return `${bin.lower.toFixed(1)}点以上・${bin.upper.toFixed(1)}点未満`;
}
export function histogramDomain(bins) {
  if (!bins.length) return { first: 0, last: 100 };
  return { first: bins[0].lower, last: bins.at(-1).upper };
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
export function histogram(initialBins, { binWidth, onChange, onError }) {
  let bins = initialBins;
  const figure = el("figure", null, { className: "histogram" });
  figure.setAttribute("aria-label", "点数の分布");
  if (!bins.length) {
    figure.append(
      el("p", "表示できる点数がありません。", { className: "muted" }),
    );
    return figure;
  }
  const head = el("div", null, { className: "histogram-controls" });
  const widthSelect = el("select", null, { className: "histogram-bin-width" });
  widthSelect.setAttribute("aria-label", "点数の刻み幅");
  for (const width of scoreBinWidths)
    widthSelect.append(el("option", binWidthLabel(width), { value: width }));
  widthSelect.value = String(binWidth);
  head.append(widthSelect);
  const graphic = node("svg", {
    viewBox: "0 0 360 260",
    class: "histogram-svg",
    role: "img",
  });
  const caption = el("figcaption", "", {
    role: "status",
    className: "histogram-caption",
  });
  const select = el("select", null, { id: "histogram-bin" });
  const selector = el("div", null, { className: "quick-filter" });
  selector.append(el("label", "点数帯", { htmlFor: select.id }), select);
  let selected = 0,
    bars = [];
  function choose(index) {
    selected = index;
    select.value = String(index);
    bars.forEach((bar, i) =>
      bar?.classList.toggle("is-selected", i === selected),
    );
    caption.textContent = `${histogramLabel(bins[selected], binWidth)}：${bins[selected].count}回`;
  }
  function draw() {
    graphic.replaceChildren();
    select.replaceChildren();
    bars = [];
    const { first, last } = histogramDomain(bins);
    const total = bins.reduce((sum, bin) => sum + bin.count, 0);
    graphic.setAttribute(
      "aria-label",
      `点数の分布、${binWidthLabel(binWidth)}、合計${total}回`,
    );
    selected = bins.reduce(
      (best, bin, i) => (bin.count > bins[best].count ? i : best),
      0,
    );
    const left = 46,
      top = 20,
      width = 304,
      height = 196,
      bottom = top + height,
      scale = width / (last - first || 1);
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
    for (let i = 0; i < bins.length; i++) {
      const bin = bins[i],
        barHeight = (bin.count / ceiling) * height,
        bandWidth = (binWidth / 1000) * scale,
        inset = Math.min(0.3, bandWidth * 0.15),
        label = histogramLabel(bin, binWidth);
      const bar = node("rect", {
        x: left + (bin.lower - first) * scale + inset,
        y: bottom - barHeight,
        width: bandWidth - inset * 2,
        height: barHeight,
        class: "histogram-bar",
      });
      const title = node("title", {}, `${label}：${bin.count}回`);
      bar.append(title);
      bar.onclick = () => choose(i);
      graphic.append(bar);
      bars[i] = bar;
      select.append(
        el("option", `${label}（${bin.count}回）`, {
          value: String(i),
        }),
      );
    }
    const end = Math.min(last, 100);
    const startMilli = Math.round(first * 1000);
    const endMilli = Math.round(end * 1000);
    const step = [100, 200, 500, 1000, 2000, 5000, 10000, 20000].find(
      (value) => value >= Math.max(binWidth, (endMilli - startMilli) / 6),
    );
    const marks = [first];
    for (
      let mark = (Math.floor(startMilli / step) + 1) * step;
      mark < endMilli;
      mark += step
    )
      marks.push(mark / 1000);
    if (end > first) marks.push(end);
    for (const mark of marks) {
      if (
        mark !== first &&
        mark !== end &&
        (((mark - first) / (last - first)) * width <
          String(first).length * 7 + 12 ||
          ((end - mark) / (last - first)) * width < String(end).length * 7 + 12)
      )
        continue;
      const x =
        end === first
          ? left + width / 2
          : left + ((mark - first) / (last - first)) * width;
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
              end === first
                ? "middle"
                : mark === end
                  ? "end"
                  : mark === first
                    ? "start"
                    : "middle",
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
  widthSelect.onchange = async () => {
    const width = Number(widthSelect.value);
    const hadFocus = document.activeElement === widthSelect;
    widthSelect.disabled = true;
    try {
      bins = await onChange(width);
      binWidth = width;
      draw();
    } catch (error) {
      widthSelect.value = String(binWidth);
      onError(error);
    } finally {
      widthSelect.disabled = false;
      if (hadFocus && document.activeElement === document.body)
        widthSelect.focus({ preventScroll: true });
    }
  };
  select.onchange = () => choose(Number(select.value));
  figure.append(head, graphic, caption, selector);
  draw();
  return figure;
}
