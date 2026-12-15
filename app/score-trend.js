import { validDate } from "./domain.js";
import { compareHistory } from "./preferences.js";
import { el, scoreNode } from "./ui.js";
import { frequencyTicks } from "./histogram.js";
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
    .sort((a, b) => compareHistory(b, a))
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
    ticks: Array.from(
      { length: Math.floor(max / step) - Math.ceil(min / step) + 1 },
      (_, i) => (Math.ceil(min / step) + i) * step,
    ),
  };
}

function dateTicks(points, dateOf) {
  const multipleYears =
    dateOf(points[0]).slice(0, 4) !== dateOf(points.at(-1)).slice(0, 4);
  const count = Math.min(multipleYears ? 4 : 5, points.length);
  const indices =
    count === 1
      ? [0]
      : Array.from({ length: count }, (_, i) =>
          Math.round((i * (points.length - 1)) / (count - 1)),
        );
  const format = (date) =>
    date.slice(multipleYears ? 2 : 5).replaceAll("-", "/");
  return { indices, format };
}

function dateTick(x, y, position, first, last, label) {
  return svgNode(
    "text",
    {
      x,
      y,
      "text-anchor":
        first === last
          ? "middle"
          : position === first
            ? "start"
            : position === last
              ? "end"
              : "middle",
      class: "histogram-tick",
    },
    label,
  );
}

export function datedTrend(
  points,
  { label, onSelect, selectedDate, calendar = false, unit = "点" },
) {
  const box = el("div", null, { className: "rating-trend" });
  const axisValue = ({ date, visit }) => (calendar ? Date.parse(date) : visit);
  const first = axisValue(points[0]),
    last = axisValue(points.at(-1));
  const values = points.filter(({ score }) => score !== null);
  const { min, max, ticks } =
    unit === "点"
      ? trendScale(values.map(({ score }) => ({ scoreMilli: score * 1000 })))
      : (() => {
          const ticks = frequencyTicks(
            values.reduce((max, { score }) => Math.max(max, score), 0),
          );
          return { min: 0, max: ticks.at(-1), ticks };
        })();
  const left = 37,
    right = 342,
    top = 12,
    bottom = 117;
  const x = (visit) =>
    first === last
      ? (left + right) / 2
      : left + ((visit - first) / (last - first)) * (right - left);
  const y = (score) => bottom - ((score - min) / (max - min)) * (bottom - top);
  const chart = svgNode("svg", {
    viewBox: "0 0 360 145",
    class: "trend-svg",
    "aria-hidden": "true",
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
  const line = [];
  const provisionalLine = [];
  let lastLine;
  for (const [i, point] of points.entries()) {
    const { score } = point;
    if (score === null) {
      lastLine = undefined;
      continue;
    }
    const previous = points[i - 1];
    const next = points[i + 1]?.score;
    const center = x(axisValue(point));
    if (previous?.score != null) {
      const path =
        point.provisional || previous.provisional ? provisionalLine : line;
      if (lastLine !== path)
        path.push(`M${x(axisValue(previous))},${y(previous.score)}`);
      path.push(`L${center},${y(score)}`);
      lastLine = path;
    }
    if (previous?.score == null && next == null)
      chart.append(
        svgNode("circle", {
          cx: center,
          cy: y(score),
          r: 4,
          class: "trend-point",
        }),
      );
  }
  chart.append(svgNode("path", { d: line.join(" "), class: "trend-line" }));
  if (provisionalLine.length)
    chart.append(
      svgNode("path", {
        d: provisionalLine.join(" "),
        class: "trend-line rating-trend-provisional",
      }),
    );
  const { indices, format } = dateTicks(points, ({ date }) => date);
  for (const [labelIndex, i] of indices.entries()) {
    const position =
      calendar && first !== last
        ? first + ((last - first) * labelIndex) / (indices.length - 1)
        : axisValue(points[i]);
    const date = calendar
      ? new Date(position).toISOString().slice(0, 10)
      : points[i].date;
    chart.append(
      dateTick(x(position), 137, position, first, last, format(date)),
    );
  }
  const guide = svgNode("line", {
    y1: top,
    y2: bottom,
    class: "rating-trend-guide",
  });
  const mark = svgNode("circle", { r: 4, class: "trend-point is-selected" });
  chart.append(guide, mark);
  const control = el("div", null, {
    className: "rating-trend-control",
    tabIndex: 0,
  });
  control.setAttribute("role", "slider");
  control.setAttribute("aria-label", `${label}グラフの日付`);
  control.setAttribute("aria-valuemin", "1");
  control.setAttribute("aria-valuemax", String(points.length));
  const latest = points.length - 1;
  let active = latest;
  const show = (index) => {
    active = Math.max(0, Math.min(latest, index));
    const point = points[active];
    const { date, score, count } = point;
    const center = x(axisValue(point));
    guide.setAttribute("x1", center);
    guide.setAttribute("x2", center);
    mark.setAttribute("visibility", score === null ? "hidden" : "visible");
    if (score !== null) {
      mark.setAttribute("cx", center);
      mark.setAttribute("cy", y(score));
    }
    control.setAttribute("aria-valuenow", String(active + 1));
    control.setAttribute(
      "aria-valuetext",
      `${date.replaceAll("-", "/")}、${score === null ? (count === undefined ? "点数なし" : `対象${count}曲`) : `${point.provisional ? "暫定 " : ""}${unit === "点" ? score.toFixed(3) : score}${unit}`}`,
    );
    onSelect(point);
  };
  chart.addEventListener("click", (event) => {
    const bounds = chart.getBoundingClientRect();
    if (!bounds.width) return;
    const position = ((event.clientX - bounds.left) / bounds.width) * 360;
    if (!calendar)
      show(Math.round(((position - left) / (right - left)) * latest));
    else {
      const nearest = points.reduce(
        (best, point, i) =>
          Math.abs(x(axisValue(point)) - position) <
          Math.abs(x(axisValue(points[best])) - position)
            ? i
            : best,
        0,
      );
      show(nearest);
    }
  });
  control.addEventListener("keydown", (event) => {
    let index;
    if (event.key === "ArrowRight" || event.key === "ArrowUp")
      index = active + 1;
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown")
      index = active - 1;
    else if (event.key === "Home") index = 0;
    else if (event.key === "End") index = latest;
    else return;
    event.preventDefault();
    show(index);
  });
  control.append(chart);
  box.append(control);
  const selected = points.findIndex((point) => point.date === selectedDate);
  show(selected < 0 ? latest : selected);
  return box;
}

export function scoreBoxPlot(days, mean, { onSelect } = {}) {
  if (!days.length)
    return {
      element: el("p", "日付と確認済みの点数がある記録がありません。", {
        className: "muted",
      }),
    };

  const plot = el("div", null, { className: "score-box-plot" });
  const chart = svgNode("svg", {
    viewBox: "0 0 360 176",
    class: "trend-svg",
    role: "img",
    "aria-label":
      "歌唱日ごとの平均点の推移と点数の分布。実線は日別平均、箱は中央の50％、箱の中の線は中央値、ひげは最低点から最高点。",
    "aria-describedby": "score-box-plot-mean",
  });
  const left = 37,
    right = 342,
    top = 12,
    bottom = 147;
  const { min, max, ticks } = trendScale([
    { scoreMilli: mean * 1000 },
    ...days.flatMap(({ min, max }) => [
      { scoreMilli: min * 1000 },
      { scoreMilli: max * 1000 },
    ]),
  ]);
  const step = (right - left) / days.length;
  const halfBox = Math.min(12, step * 0.35);
  const x = (i) => left + (i + 0.5) * step;
  const y = (score) => bottom - ((score - min) / (max - min)) * (bottom - top);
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
  const guide = svgNode("line", {
    y1: top,
    y2: bottom,
    class: "rating-trend-guide",
  });
  chart.append(
    guide,
    svgNode("line", {
      x1: left,
      x2: right,
      y1: y(mean),
      y2: y(mean),
      class: "box-plot-mean",
    }),
  );
  for (const [i, { min, q1, median, q3, max }] of days.entries()) {
    const center = x(i);
    const group = svgNode("g", { class: "box-plot-day" });
    if (min === max) {
      group.append(svgNode("circle", { cx: center, cy: y(median), r: 2.5 }));
    } else {
      const cap = halfBox * 0.65;
      group.append(
        svgNode("path", {
          d: [
            `M${center},${y(max)}V${y(q3)}`,
            `M${center},${y(q1)}V${y(min)}`,
            `M${center - cap},${y(max)}h${cap * 2}`,
            `M${center - cap},${y(min)}h${cap * 2}`,
          ].join(" "),
        }),
        svgNode("rect", {
          x: center - halfBox,
          width: halfBox * 2,
          y: y(q3),
          height: y(q1) - y(q3),
        }),
        svgNode("line", {
          x1: center - halfBox,
          x2: center + halfBox,
          y1: y(median),
          y2: y(median),
        }),
      );
    }
    chart.append(group);
  }
  if (days.length > 1)
    chart.append(
      svgNode("polyline", {
        points: days.map((day, i) => `${x(i)},${y(day.mean)}`).join(" "),
        class: "box-plot-daily-line",
      }),
    );
  const marker = svgNode("circle", { r: 3.8, class: "box-plot-daily-marker" });
  chart.append(marker);
  const { indices, format } = dateTicks(days, ({ date }) => date);
  for (const i of indices)
    chart.append(
      dateTick(
        x(i),
        167,
        i,
        x(i) < left + 24 ? 0 : -1,
        x(i) > right - 24 ? days.length - 1 : -1,
        format(days[i].date),
      ),
    );

  const legend = el("p", `全期間平均 ${mean.toFixed(3)}点`, {
    id: "score-box-plot-mean",
    className: "box-plot-legend",
  });
  plot.append(chart, legend);
  const choose = (i) => {
    const visibility = i === -1 ? "hidden" : "visible";
    guide.setAttribute("visibility", visibility);
    marker.setAttribute("visibility", visibility);
    if (i === -1) return;
    guide.setAttribute("x1", x(i));
    guide.setAttribute("x2", x(i));
    marker.setAttribute("cx", x(i));
    marker.setAttribute("cy", y(days[i].mean));
  };
  let selectPoint = onSelect ? (i) => onSelect(days[i].date) : null;
  if (!onSelect) {
    const select = el("select", null, { id: "score-box-plot-day" });
    const picker = el("div", null, { className: "quick-filter" });
    picker.append(el("label", "歌唱日", { htmlFor: select.id }), select);
    days.forEach(({ date, count }, i) =>
      select.append(
        el("option", `${date.replaceAll("-", "/")}（${count}回）`, {
          value: String(i),
        }),
      ),
    );
    const selectedMean = el("span", null, {
      className: "sr-only",
      role: "status",
    });
    selectPoint = (i) => {
      choose(i);
      select.value = String(i);
      selectedMean.textContent = `${days[i].date.replaceAll("-", "/")}、平均 ${days[i].mean.toFixed(3)}点`;
    };
    select.onchange = () => selectPoint(Number(select.value));
    plot.append(picker, selectedMean);
    selectPoint(days.length - 1);
  }
  chart.onclick = (event) => {
    const { left: start, width } = chart.getBoundingClientRect();
    if (!width) return;
    const position = ((event.clientX - start) / width) * 360;
    const i = Math.max(
      0,
      Math.min(days.length - 1, Math.floor((position - left) / step)),
    );
    selectPoint(i);
  };
  return {
    element: plot,
    selectDate: (date) => choose(days.findIndex((day) => day.date === date)),
  };
}

export function scoreTrend(records) {
  const box = el("section", null, { className: "score-trend" });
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
    viewBox: "0 0 360 224",
    class: "trend-svg",
    role: "img",
    "aria-label": `点数の推移、横軸は歌唱日（1回ごとに等間隔）、縦軸は点数、${points.length}回分`,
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
  const { indices, format } = dateTicks(points, ({ sungDate }) => sungDate);
  for (const i of indices)
    graphic.append(
      dateTick(
        x(i),
        bottom + 19,
        i,
        0,
        points.length - 1,
        format(points[i].sungDate),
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
