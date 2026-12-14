import { validDate } from "./domain.js";
import { el, scoreNode } from "./ui.js";
const ns = "http://www.w3.org/2000/svg";
const svgNode = (tag, attrs = {}, text = null) => {
  const node = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attrs))
    node.setAttribute(key, String(value));
  if (text !== null) node.textContent = text;
  return node;
};
export function scoreSeries(records) {
  return records
    .filter(
      (p) =>
        p.status === "confirmed" &&
        Number.isInteger(p.scoreMilli) &&
        p.scoreMilli >= 0 &&
        p.scoreMilli <= 100000 &&
        p.sungDate &&
        validDate(p.sungDate) &&
        Number.isInteger(p.sameDayOrder) &&
        p.sameDayOrder > 0,
    )
    .sort(
      (a, b) =>
        a.sungDate.localeCompare(b.sungDate) ||
        a.sameDayOrder - b.sameDayOrder ||
        a.id.localeCompare(b.id),
    )
    .map((record, i) => ({ ...record, count: i + 1 }));
}
export function trendScale(points) {
  if (!points.length)
    return { min: 0, max: 100, ticks: [0, 20, 40, 60, 80, 100] };
  let min = 100,
    max = 0;
  for (const p of points) {
    min = Math.min(min, p.scoreMilli / 1000);
    max = Math.max(max, p.scoreMilli / 1000);
  }
  min = Math.max(0, Math.floor(min) - 1);
  max = Math.min(100, Math.ceil(max) + 1);
  const step = [1, 2, 5, 10, 20, 25].find((n) => n >= (max - min) / 4) || 25;
  return {
    min,
    max,
    ticks: [
      min,
      ...Array.from({ length: 101 }, (_, i) => i).filter(
        (i) => i > min && i < max && i % step === 0,
      ),
      max,
    ],
  };
}

export function singingRateTrend(points) {
  const box = el("div", null, { className: "rating-trend" });
  box.append(el("h3", "歌唱レートの推移"));
  if (!points.length) {
    box.append(
      el("p", "同じ曲を別の日に歌うと記録が始まります。", {
        className: "muted",
      }),
    );
    return box;
  }
  const times = points.map(({ date }) => Date.parse(date));
  const first = times[0],
    last = times.at(-1);
  const { min, max, ticks } = trendScale(
    points.map(({ score }) => ({ scoreMilli: score * 1000 })),
  );
  const left = 37,
    right = 342,
    top = 12,
    bottom = 117;
  const x = (i) =>
    first === last
      ? (left + right) / 2
      : left + ((times[i] - first) / (last - first)) * (right - left);
  const y = (score) => bottom - ((score - min) / (max - min)) * (bottom - top);
  const chart = svgNode("svg", {
    viewBox: "0 0 360 145",
    class: "trend-svg",
    role: "img",
    "aria-label":
      "歌唱日ごとの歌唱レート。歌唱日を選ぶと、その日の点数を確認できます。",
  });
  for (const tick of ticks) {
    chart.append(
      svgNode("line", {
        x1: left,
        x2: right,
        y1: y(tick),
        y2: y(tick),
        class: "histogram-grid",
      }),
      svgNode(
        "text",
        {
          x: left - 6,
          y: y(tick) + 4,
          "text-anchor": "end",
          class: "histogram-tick",
        },
        tick,
      ),
    );
  }
  if (points.length > 1) {
    chart.append(
      svgNode("polyline", {
        points: points.map(({ score }, i) => `${x(i)},${y(score)}`).join(" "),
        class: "trend-line",
      }),
    );
  }
  const indices = points.length > 1 ? [0, points.length - 1] : [0];
  for (const i of indices) {
    chart.append(
      svgNode(
        "text",
        {
          x: x(i),
          y: 137,
          "text-anchor": first === last ? "middle" : i === 0 ? "start" : "end",
          class: "histogram-tick",
        },
        points[i].date.replaceAll("-", "/"),
      ),
    );
  }
  const mark = svgNode("circle", { r: 4, class: "trend-point is-selected" });
  chart.append(mark);
  const caption = el("p", null, { className: "trend-caption", role: "status" });
  const select = el("select", null, { id: "rating-date" });
  points.forEach(({ date }, i) => {
    select.append(
      el("option", date.replaceAll("-", "/"), { value: String(i) }),
    );
  });
  const show = (i) => {
    const { date, score, count } = points[i];
    mark.setAttribute("cx", x(i));
    mark.setAttribute("cy", y(score));
    caption.replaceChildren(
      el("span", `${date.replaceAll("-", "/")} · ${count}曲`),
      scoreNode(score),
    );
    select.value = String(i);
  };
  select.onchange = () => show(Number(select.value));
  box.append(chart, caption);
  if (points.length > 1) {
    const controls = el("div", null, { className: "quick-filter" });
    controls.append(el("label", "歌唱日", { htmlFor: select.id }), select);
    box.append(controls);
  }
  show(points.length - 1);
  return box;
}

export function scoreTrend(records) {
  const box = el("section", null, { className: "score-trend" });
  const heading = el("h2", "点数の推移");
  box.append(heading);
  const points = scoreSeries(records);
  if (!points.length) {
    box.append(
      el("p", "推移を表示できる記録がありません。", {
        className: "muted",
      }),
    );
    return box;
  }
  const graphic = svgNode("svg", {
    viewBox: "0 0 360 240",
    class: "trend-svg",
    role: "img",
    "aria-label": `点数の推移、横軸は歌唱回数、縦軸は点数、${points.length}回分`,
  });
  const { min, max, ticks } = trendScale(points),
    left = 44,
    top = 20,
    width = 304,
    height = 172,
    bottom = top + height;
  const x = (i) =>
    points.length === 1
      ? left + width / 2
      : left + (i / (points.length - 1)) * width;
  const y = (value) => bottom - ((value - min) / (max - min)) * height;
  for (const tick of ticks) {
    graphic.append(
      svgNode("line", {
        x1: left,
        y1: y(tick),
        x2: left + width,
        y2: y(tick),
        class: "histogram-grid",
      }),
      svgNode(
        "text",
        {
          x: left - 7,
          y: y(tick) + 4,
          "text-anchor": "end",
          class: "histogram-tick",
        },
        tick,
      ),
    );
  }
  graphic.append(
    svgNode("text", { x: left, y: 12, class: "histogram-tick" }, "点数"),
  );
  if (points.length > 1)
    graphic.append(
      svgNode("polyline", {
        points: points
          .map((p, i) => `${x(i)},${y(p.scoreMilli / 1000)}`)
          .join(" "),
        class: "trend-line",
      }),
    );
  const marks = new Set([0, points.length - 1]);
  const step = Math.max(1, Math.ceil((points.length - 1) / 5));
  for (let i = step; i < points.length - 1; i += step)
    if (x(i) - left >= 28 && left + width - x(i) >= 28) marks.add(i);
  for (const i of [...marks].sort((a, b) => a - b))
    graphic.append(
      svgNode(
        "text",
        {
          x: x(i),
          y: bottom + 19,
          "text-anchor":
            points.length === 1
              ? "middle"
              : i === 0
                ? "start"
                : i === points.length - 1
                  ? "end"
                  : "middle",
          class: "histogram-tick",
        },
        i + 1,
      ),
    );
  graphic.append(
    svgNode(
      "text",
      {
        x: left + width,
        y: 234,
        "text-anchor": "end",
        class: "histogram-tick",
      },
      "歌唱回数",
    ),
  );
  const caption = el("p", null, { className: "trend-caption", role: "status" });
  const select = el("select", null, { id: "trend-record" });
  const controls = el("div", null, { className: "quick-filter" });
  controls.append(el("label", "歌唱回", { htmlFor: select.id }), select);
  const circles = [];
  const choose = (index) => {
    const p = points[index];
    select.value = String(index);
    circles.forEach((node, i) =>
      node.classList.toggle("is-selected", i === index),
    );
    caption.replaceChildren(
      el("span", `${p.count}回目 · ${p.sungDate.replaceAll("-", "/")}`),
      scoreNode(p.scoreMilli / 1000, "trend-score"),
    );
  };
  for (const [i, p] of points.entries()) {
    const point = svgNode("circle", {
      cx: x(i),
      cy: y(p.scoreMilli / 1000),
      r: 4,
      class: "trend-point",
    });
    point.append(
      svgNode(
        "title",
        {},
        `${p.count}回目 ${(p.scoreMilli / 1000).toFixed(3)}点`,
      ),
    );
    point.onclick = () => choose(i);
    circles.push(point);
    graphic.append(point);
    select.append(
      el("option", `${p.count}回目 · ${p.sungDate.replaceAll("-", "/")}`, {
        value: String(i),
      }),
    );
  }
  select.onchange = () => choose(Number(select.value));
  box.append(graphic, caption, controls);
  choose(points.length - 1);
  return box;
}
