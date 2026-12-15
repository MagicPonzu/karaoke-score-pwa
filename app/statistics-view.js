import { histogram } from "./histogram.js";
import { pieChart } from "./pie-chart.js";
import {
  el,
  button,
  section,
  fold,
  scoreNode,
  songIdentity,
  searchKey,
} from "./ui.js";
import {
  singingRate,
  singingRateLimit,
  statistics,
  statisticsHistory,
  dailyScoreDistributions,
  recordsByDay,
} from "./statistics.js";
import { datedTrend, scoreBoxPlot } from "./score-trend.js";
import { preferences as personalPreferences } from "./preferences.js";
import { selectableCategoryFilters } from "./categories.js";

const date = (value) => value?.replaceAll("-", "/") || "日付なし";

function rankedSong(rank, song, value, onSong) {
  const row = onSong
    ? button("", onSong, "ranking-row")
    : el("div", null, { className: "ranking-row" });
  row.append(
    el("span", String(rank), { className: "ranking-number" }),
    songIdentity(song),
    value,
  );
  const item = el("li");
  item.append(row);
  return item;
}

function rateValue(rate) {
  const value = el("div", null, { className: "rating-value" });
  if (rate.score !== null) value.append(scoreNode(rate.score, "rating-score"));
  if (rate.provisional || rate.score === null)
    value.append(
      el(
        "small",
        `${rate.provisional ? "暫定・" : ""}${rateProgress(rate.allTime.length, rate.recent.length)}`,
        { className: "muted" },
      ),
    );
  return value;
}

function rateProgress(allTime, recent) {
  return `全期間 ${allTime}/${singingRateLimit}曲・直近 ${recent}/${singingRateLimit}曲`;
}

export function singingRateResult(rate, before) {
  const value = rateValue(rate);
  if (rate.score !== null && !rate.provisional && before?.provisional)
    value.append(el("span", "両方の枠が10曲に到達"));
  else if (rate.score !== null && before?.score === null)
    value.append(el("span", "算出できました"));
  else if (
    rate.score !== null &&
    typeof before?.score === "number" &&
    rate.provisional === before.provisional
  ) {
    const start = Math.round(Number(before.score.toFixed(3)) * 1000);
    const end = Math.round(Number(rate.score.toFixed(3)) * 1000);
    const difference = end - start;
    const up = difference > 0;
    const amount = (Math.abs(difference) / 1000).toFixed(3);
    const delta = el(
      "strong",
      difference === 0 ? "変化なし" : (up ? "▲ " : "▼ ") + amount,
      {
        className:
          difference === 0 ? "muted" : up ? "rating-gain" : "rating-loss",
      },
    );
    if (difference)
      delta.setAttribute(
        "aria-label",
        (up ? "上昇 " : "下降 ") + amount + "点",
      );
    value.append(delta);
    if (
      difference &&
      !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      const score = value.firstChild;
      score.setAttribute("aria-label", rate.score.toFixed(3));
      score.setAttribute("role", "img");
      score.firstChild.textContent = before.score.toFixed(3).split(".")[0];
      score.lastChild.textContent = "." + before.score.toFixed(3).split(".")[1];
      delta.style.opacity = "0";
      let started;
      const frame = (now) => {
        if (!value.isConnected) return;
        started ??= now;
        const progress = Math.min(1, (now - started) / 650);
        const milli = Math.round(
          start + difference * (1 - (1 - progress) ** 3),
        );
        const [integer, fraction] = (milli / 1000).toFixed(3).split(".");
        score.firstChild.textContent = integer;
        score.lastChild.textContent = "." + fraction;
        if (progress < 1) requestAnimationFrame(frame);
        else {
          delta.style.opacity = "";
          delta.animate?.(
            [
              {
                opacity: 0,
                transform: "translateY(" + (up ? 10 : -10) + "px)",
              },
              { opacity: 1, transform: "translateY(0)" },
            ],
            { duration: 240, easing: "ease-out" },
          );
        }
      };
      requestAnimationFrame(frame);
    }
  }
  return section(el("h2", "歌唱レート"), value);
}

export function rateSuggestions(rate, onSong) {
  if (!rate.suggestions?.length) return null;
  const box = fold("推奨曲");
  box.append(el("p", "予想レート", { className: "suggestion-heading muted" }));
  const list = el("ol", null, { className: "rating-songs" });
  rate.suggestions.forEach((item, index) => {
    const info = el("span", null, { className: "suggestion-detail" });
    if (item.forecast === null)
      info.append(
        el("small", rateProgress(item.allTimeCount, item.recentCount)),
      );
    else {
      info.append(scoreNode(item.forecast, "score-inline"));
      if (item.provisional) info.append(el("small", "暫定"));
    }
    list.append(
      rankedSong(index + 1, item.song, info, () => onSong(item.song.id)),
    );
  });
  box.append(list);
  return box;
}

function dailyRecords(data, preferences, songsById, onDayRecord) {
  const days = recordsByDay(data.performances);
  if (!days.length) return null;
  const box = fold("日付別の記録");
  box.id = "daily-records";
  box.open = !!preferences.day;
  const picker = el("select", null, { id: "record-day" });
  for (const day of days)
    picker.append(el("option", date(day.date), { value: day.date }));
  picker.value = days.some((day) => day.date === preferences.day)
    ? preferences.day
    : days[0].date;
  const summary = el("div", null, { className: "daily-swipe" });
  const announcement = el("span", "", { className: "sr-only", role: "status" });
  const panelFor = (index) => {
    const day = days[index];
    const panel = el("div", null, { className: "daily-day" });
    const totals = el("p", day.songCount + "曲　平均 ");
    totals.append(scoreNode(day.mean, "score-inline"));
    const list = el("div", null, { className: "song-list" });
    for (const record of day.records) {
      const song = songsById.get(record.songId) || {
        title: record.titleCandidate || "曲名なし",
        artist: record.artistCandidate || "",
      };
      const row = button("", () => onDayRecord(record.id, day.date), "song");
      const values = el("span", null, { className: "song-values" });
      values.append(
        record.status === "confirmed"
          ? scoreNode(record.scoreMilli / 1000)
          : el("small", "確認待ち"),
      );
      row.append(songIdentity(song, { showCategory: true }), values);
      list.append(row);
    }
    panel.append(totals, list);
    return panel;
  };
  let current;
  let preview;
  let previewIndex;
  let animations = [];
  const resetSwipe = () => {
    for (const animation of animations) animation.cancel();
    animations = [];
    if (current) current.style.transform = "";
    preview?.remove();
    preview = null;
    previewIndex = null;
  };
  const draw = () => {
    resetSwipe();
    current = panelFor(picker.selectedIndex);
    summary.replaceChildren(current);
  };
  picker.onchange = () => {
    preferences.day = picker.value;
    draw();
  };
  box.ontoggle = () => {
    preferences.day = box.open ? picker.value : "";
  };
  const translate = (distance) => "translateX(" + distance + "px)";
  const placePreview = (index) => {
    if (index === previewIndex) return;
    preview?.remove();
    preview = days[index] ? panelFor(index) : null;
    previewIndex = index;
    if (preview) {
      preview.classList.add("daily-preview");
      preview.inert = true;
      summary.append(preview);
    }
  };
  let touchStart;
  let swiped = false;
  summary.onpointerdown = (event) => {
    if (!event.isPrimary || animations.length) return;
    swiped = false;
    if (event.pointerType === "touch")
      touchStart = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        width: summary.clientWidth,
      };
  };
  summary.onpointercancel = (event) => {
    if (touchStart?.id !== event.pointerId) return;
    touchStart = null;
    resetSwipe();
  };
  summary.onpointermove = (event) => {
    if (touchStart?.id !== event.pointerId) return;
    const dx = event.clientX - touchStart.x;
    const dy = event.clientY - touchStart.y;
    if (!swiped) {
      if (Math.abs(dy) >= 8 && Math.abs(dy) > Math.abs(dx)) {
        touchStart = null;
        return;
      }
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
      swiped = true;
    }
    const direction = dx > 0 ? -1 : 1;
    placePreview(picker.selectedIndex - direction);
    const width = touchStart.width;
    const distance = preview
      ? Math.max(-width, Math.min(width, dx))
      : Math.max(-30, Math.min(30, dx * 0.24));
    current.style.transform = translate(distance);
    if (preview)
      preview.style.transform = translate(direction * width + distance);
  };
  summary.onpointerup = (event) => {
    if (touchStart?.id !== event.pointerId) return;
    const { x, width } = touchStart;
    touchStart = null;
    if (!swiped) return;
    const dx = event.clientX - x;
    const direction = dx > 0 ? -1 : 1;
    const advance =
      preview &&
      previewIndex === picker.selectedIndex - direction &&
      Math.abs(dx) >= Math.max(45, width * 0.18);
    const settle = () => {
      if (advance) {
        const previousScroll = window.scrollY;
        const shorter = preview.offsetHeight < current.offsetHeight;
        picker.selectedIndex = previewIndex;
        picker.onchange();

        // Use the pre-swipe position even if the browser anchors to a
        // different element after we replace the day's records.
        const layoutScroll = window.scrollY;
        let target = previousScroll;
        if (shorter) {
          const lastSong = current.querySelector(".song:last-child");
          const last = lastSong.getBoundingClientRect();
          if (last.top + layoutScroll < previousScroll) {
            const viewportBottom = Math.min(
              window.visualViewport?.height ?? window.innerHeight,
              document.querySelector("nav")?.getBoundingClientRect().top ??
                window.innerHeight,
            );
            const boxTop = box.getBoundingClientRect().top;
            target = Math.min(
              previousScroll,
              layoutScroll +
                Math.max(boxTop - 8, last.bottom - viewportBottom + 8),
            );
          }
        }
        window.scrollTo({ top: target, behavior: "instant" });
        announcement.textContent = date(picker.value);
      } else resetSwipe();
    };
    if (
      !current.animate ||
      globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      settle();
      return;
    }
    const timing = { duration: 180, easing: "ease-out", fill: "forwards" };
    const motion = current.animate(
      [
        { transform: current.style.transform },
        { transform: translate(advance ? -direction * width : 0) },
      ],
      timing,
    );
    animations.push(motion);
    motion.onfinish = settle;
    if (preview) {
      const side = picker.selectedIndex - previewIndex;
      animations.push(
        preview.animate(
          [
            { transform: preview.style.transform },
            { transform: translate(advance ? 0 : side * width) },
          ],
          timing,
        ),
      );
    }
  };
  summary.addEventListener(
    "click",
    (event) => {
      if (!swiped || !event.detail) return;
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true },
  );
  draw();
  box.append(
    el("label", "歌唱日", { htmlFor: picker.id }),
    picker,
    summary,
    announcement,
  );
  return box;
}

function singingRateHelp() {
  const help = el("div", null, { className: "rating-help" });
  const bubble = el(
    "p",
    "全期間の上位10曲を先に選び、残りの曲から直近5回の上位10曲を選びます。点数は曲一覧と同じ方法で計算し、2つの平均を同じ重さで合わせます。別々の2日以上に採点した曲が対象です。",
    {
      id: "rating-help-text",
      className: "rating-bubble",
      hidden: true,
    },
  );
  const setOpen = (open) => {
    bubble.hidden = !open;
    question.setAttribute("aria-expanded", String(open));
  };
  const question = button("", () => setOpen(bubble.hidden));
  question.append(el("span", "?", { className: "rating-help-icon" }));
  question.setAttribute("aria-label", "歌唱レートの算出方法");
  question.setAttribute("aria-controls", bubble.id);
  setOpen(false);
  question.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setOpen(false);
  });
  question.addEventListener("blur", () => setOpen(false));
  help.append(question, bubble);
  return help;
}

function singingRateSummary(data, onSong) {
  const rate = singingRate(data.songs, data.performances, {
    history: true,
    suggestions: true,
    settings: data.settings,
  });
  const heading = el("div", null, { className: "rating-heading" });
  heading.append(
    el("h2", "歌唱レート"),
    el("small", "全期間と直近5回の上位10曲ずつ", {
      className: "rating-explainer",
    }),
    singingRateHelp(),
  );
  const display = el("div", null, { role: "status" });
  const songs = fold("採用曲");
  const songLabel = songs.firstElementChild;
  const columns = el("div", null, { className: "rating-song-columns" });
  const groups = [
    ["allTime", "全期間"],
    ["recent", "直近"],
  ].map(([key, label]) => {
    const list = el("ol", null, { className: "rating-songs" });
    const group = el("div");
    const empty = el("p", "対象曲なし", { className: "muted", hidden: true });
    group.append(el("h3", label), empty, list);
    columns.append(group);
    return { key, empty, list };
  });
  songs.append(columns);
  const show = (value) => {
    const line = rateValue(value);
    if (value.date)
      line.append(el("span", date(value.date), { className: "muted" }));
    display.replaceChildren(line);
    songs.hidden = !value.count;
    songLabel.textContent = value.score === null ? "対象曲" : "採用曲";
    for (const { key, empty, list } of groups) {
      const rows = value[key];
      empty.hidden = !!rows.length;
      list.replaceChildren(
        ...rows.map(({ song, score }, index) =>
          rankedSong(index + 1, song, scoreNode(score, "score-inline"), () =>
            onSong(song.id),
          ),
        ),
      );
    }
  };
  const box = section(heading, display);
  box.className = "rating-panel";
  if (rate.points.length)
    box.append(
      datedTrend(rate.points, { label: "歌唱レート", onSelect: show }),
    );
  show(rate);
  box.append(songs);
  const candidates = rateSuggestions(rate, onSong);
  if (candidates) box.append(candidates);
  return box;
}

const metrics = [
  { key: "mean", label: "平均点", unit: "点" },
  { key: "count", label: "歌唱回数", unit: "回" },
  { key: "songCount", label: "歌った曲", unit: "曲" },
  { key: "days", label: "歌った日数", unit: "日" },
];

function metricValue(value, unit) {
  if (unit === "点") return scoreNode(value);
  const count = el("span", null, { className: "stat-count" });
  count.append(el("strong", String(value)), el("small", unit));
  return count;
}

function metricCards(stats, { getHistory, getDistributions }, preferences) {
  const grid = el("div", null, { className: "stats-summary" });
  const panel = section();
  panel.id = "stats-history";
  panel.className = "metric-history";
  const controls = new Map();
  let history;
  let distributions;
  const show = (key) => {
    preferences.metric = key;
    for (const [id, control] of controls)
      control.setAttribute("aria-expanded", String(id === key));
    panel.hidden = !key;
    panel.replaceChildren();
    if (!key) return;
    if (key === "mean") {
      distributions ??= getDistributions();
      panel.append(scoreBoxPlot(distributions, stats.mean));
      return;
    }
    const { label, unit } = metrics.find((metric) => metric.key === key);
    history ??= getHistory();
    const points = history.map(({ date, visit, [key]: score }) => ({
      date,
      visit,
      score,
    }));
    if (!points.some(({ score }) => score !== null)) {
      panel.append(
        el("p", "日付のある記録がありません。", { className: "muted" }),
      );
      return;
    }
    const caption = el("p", null, {
      role: "status",
      className: "trend-caption",
    });
    panel.append(
      datedTrend(points, {
        label,
        calendar: true,
        unit,
        onSelect: ({ date: selected, score }) =>
          caption.replaceChildren(
            el("span", date(selected)),
            metricValue(score, unit),
          ),
      }),
      caption,
    );
  };
  for (const { key, label, unit } of metrics) {
    const card =
      key === "days"
        ? section()
        : button(
            "",
            () => show(preferences.metric === key ? null : key),
            "metric-button",
          );
    if (key !== "days") {
      controls.set(key, card);
      card.setAttribute("aria-controls", panel.id);
    }
    card.append(
      el("span", label, { className: "metric-label" }),
      metricValue(stats[key], unit),
    );
    grid.append(card);
  }
  show(controls.has(preferences.metric) ? preferences.metric : null);
  return [grid, panel];
}

export function mountStatistics(
  parent,
  data,
  {
    onSong,
    onDayRecord,
    onReview,
    onAdd,
    onScoreBinWidthChange,
    onError,
    preferences = {},
  },
) {
  let { scoreBinWidth } = personalPreferences(data.settings);
  const songsById = new Map(data.songs.map((song) => [song.id, song]));
  const category = el("select", null, { id: "data-category" });
  for (const [value, label] of selectableCategoryFilters(
    data.settings,
    data.songs,
    preferences.category,
  ))
    category.append(el("option", label, { value }));
  category.value = data.performances.length
    ? preferences.category || "all"
    : "all";
  const filter = el("div", null, { className: "quick-filter" });
  filter.append(
    el("label", "集計カテゴリ", { htmlFor: category.id }),
    category,
  );
  const content = el("div", null, { className: "statistics-content" });
  filter.hidden = !data.performances.length;
  parent.append(singingRateSummary(data, onSong));
  const daily = dailyRecords(data, preferences, songsById, onDayRecord);
  parent.append(filter, content);
  function table(title, rows, heading = "項目") {
    const wrapper = fold(title);
    const table = el("table", null, { className: "data-table" });
    const header = el("tr");
    for (const label of [heading, "回数", "曲数", "平均点"])
      header.append(el("th", label, { scope: "col" }));
    const head = el("thead");
    head.append(header);
    const body = el("tbody");
    for (const item of rows) {
      const row = el("tr");
      row.append(
        el("th", item.label, { scope: "row" }),
        el("td", String(item.count)),
        el("td", String(item.songCount)),
        (() => {
          const cell = el("td");
          cell.append(scoreNode(item.mean, "score-inline"));
          return cell;
        })(),
      );
      body.append(row);
    }
    table.append(head, body);
    const scroll = el("div", null, {
      className: "data-table-scroll",
      tabIndex: 0,
      role: "region",
    });
    scroll.setAttribute("aria-label", title);
    scroll.append(table);
    wrapper.append(scroll);
    return wrapper;
  }
  function draw() {
    content.replaceChildren();
    const statsFor = (width) =>
      statistics(data.songs, data.performances, category.value, width);
    const stats = statsFor(scoreBinWidth);
    if (!stats.count) {
      content.append(
        el(
          "p",
          category.value === "all"
            ? "まだ記録がありません。"
            : "このカテゴリに記録はありません。",
          { className: "empty" },
        ),
        category.value === "all"
          ? button("記録を追加", onAdd, "primary")
          : button("すべて表示", () => {
              category.value = preferences.category = "all";
              draw();
              category.focus({ preventScroll: true });
            }),
      );
      if (daily) content.append(daily);
      return;
    }
    if (stats.firstDate)
      content.append(
        el("p", `${date(stats.firstDate)} 〜 ${date(stats.lastDate)}`, {
          className: "stats-period",
        }),
      );
    content.append(
      ...metricCards(
        stats,
        {
          getHistory: () =>
            statisticsHistory(data.songs, data.performances, category.value),
          getDistributions: () =>
            dailyScoreDistributions(
              data.songs,
              data.performances,
              category.value,
            ),
        },
        preferences,
      ),
    );
    if (stats.pending)
      content.append(
        button(`未確認の記録 ${stats.pending}件`, onReview, "text-button"),
      );
    const rankings = fold("ベスト・ワースト");
    rankings.classList.add("score-ranking");
    for (const [title, rows] of [
      ["ベスト3", stats.rankings.top],
      ["ワースト3", stats.rankings.worst],
    ]) {
      if (!rows.length) continue;
      rankings.append(el("h3", title));
      const list = el("ol");
      for (const record of rows) {
        const song = songsById.get(record.songId);
        const value = el("span", null, { className: "ranking-value" });
        value.append(
          scoreNode(record.scoreMilli / 1000),
          el("small", date(record.sungDate)),
        );
        list.append(
          rankedSong(
            record.rank,
            song || {
              title: record.titleCandidate || "曲名なし",
              artist: record.artistCandidate || "アーティスト不明",
            },
            value,
            song && (() => onSong(song.id)),
          ),
        );
      }
      rankings.append(list);
    }
    if (stats.rankings.top.length) content.append(rankings);
    const chartFold = (title, key) => {
      const box = fold(title);
      box.open = preferences.charts?.[key] ?? key === "score";
      box.ontoggle = () => {
        (preferences.charts ??= {})[key] = box.open;
      };
      return box;
    };
    const distribution = chartFold("点数の分布", "score");
    distribution.append(
      histogram(stats.histogram, {
        binWidth: scoreBinWidth,
        onChange: async (width) => {
          category.disabled = true;
          try {
            await onScoreBinWidthChange(width);
            scoreBinWidth = width;
            return statsFor(width).histogram;
          } finally {
            category.disabled = false;
          }
        },
        onError,
      }),
    );
    const artists = chartFold("アーティスト別の歌唱回数", "artists");
    artists.append(pieChart("アーティスト別の歌唱回数", stats.artists));
    const categories = table(
      "カテゴリ別の歌唱回数",
      stats.categories,
      "カテゴリ",
    );
    categories.open = preferences.charts?.categories ?? false;
    categories.ontoggle = () => {
      (preferences.charts ??= {}).categories = categories.open;
    };
    const colors = {
      "": "var(--chart-series-7)",
      jpop: "var(--chart-series-0)",
      vocaloid: "var(--chart-series-2)",
      anime: "var(--chart-series-5)",
      other: "var(--chart-series-4)",
    };
    categories.insertBefore(
      pieChart(
        "カテゴリ別の歌唱回数",
        stats.categories.map((item) => ({
          ...item,
          color: colors[item.value],
        })),
      ),
      categories.querySelector(".data-table-scroll"),
    );
    content.append(
      distribution,
      ...(daily ? [daily] : []),
      artists,
      categories,
      table(
        "月別",
        stats.months.map((item) => ({
          ...item,
          label: item.month ? item.month.replace("-", "/") : "日付なし",
        })),
        "月",
      ),
    );
    const songs = fold(`曲別データ ${stats.songs.length}曲`);
    songs.open = true;
    const search = el("input", null, {
      type: "search",
      placeholder: "曲・アーティストを検索",
      value: preferences.query || "",
    });
    search.setAttribute("aria-label", "曲別データを検索");
    const sort = el("select");
    sort.setAttribute("aria-label", "曲別データの並び順");
    for (const [value, label] of [
      ["count", "歌唱回数が多い順"],
      ["mean", "平均点が高い順"],
      ["max", "最高点が高い順"],
      ["title", "曲名順"],
    ])
      sort.append(el("option", label, { value }));
    sort.value = preferences.sort || "count";
    const list = el("div", null, { className: "song-data-list" });
    const songRows = stats.songs.map((song) => ({
      ...song,
      queryKey: searchKey(song.title + " " + song.artist),
    }));
    songs.append(search, sort, list);
    function paint() {
      list.replaceChildren();
      const query = searchKey(search.value);
      const items = songRows
        .filter((song) => song.queryKey.includes(query))
        .sort(
          (a, b) =>
            (sort.value === "title"
              ? 0
              : (b[sort.value] ?? -1) - (a[sort.value] ?? -1)) ||
            a.title.localeCompare(b.title, "ja") ||
            a.artist.localeCompare(b.artist, "ja") ||
            a.id.localeCompare(b.id),
        );
      for (const song of items) {
        const row = button("", () => onSong(song.id), "song-data-row");
        row.dataset.songDataId = song.id;
        const title = el("span", null, { className: "song-data-title" });
        title.append(
          songIdentity(song, { showCategory: true }),
          el("small", `${song.count}回`),
        );
        const values = el("span", null, { className: "song-data-values" });
        for (const [label, value] of [
          ["平均", song.mean],
          ["最高", song.max],
          ["最低", song.min],
        ]) {
          const cell = el("span");
          const valueNode = el("strong");
          valueNode.append(scoreNode(value, "score-inline"));
          cell.append(el("small", label), valueNode);
          values.append(cell);
        }
        row.append(title, values);
        list.append(row);
      }
      if (!items.length)
        list.append(
          el("p", "該当する曲がありません。", { className: "empty" }),
        );
    }
    search.oninput = () => {
      preferences.query = search.value;
      paint();
    };
    sort.onchange = () => {
      preferences.sort = sort.value;
      paint();
    };
    paint();
    content.append(songs);
  }
  category.onchange = () => {
    preferences.category = category.value;
    draw();
  };
  draw();
}
