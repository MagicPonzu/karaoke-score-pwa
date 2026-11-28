import { histogram } from "./histogram.js";
import { pieChart } from "./pie-chart.js";
import { el, button, section, fold, help, scoreNode } from "./ui.js";
import { statistics } from "./statistics.js";
import { categoryFilterOptions, categoryLabel } from "./categories.js";

const date = (value) => value?.replaceAll("-", "/") || "日付なし";
export function mountStatistics(
  parent,
  data,
  { onSong, onReview, onAdd, preferences = {} },
) {
  parent
    .querySelector("h1")
    .append(
      help(
        "平均・ランキングは確認済みの点数から計算します。ランキングは歌唱1回ごとに上位・下位3件です。同点は同順位とし、新しい日付を先に表示します。平均は歌唱1回ずつを同じ重みで計算します。回数には未確認の記録も含み、歌った日数は日付がある記録から数えます。",
        "データの計算方法",
      ),
    );
  const category = el("select", null, { id: "data-category" });
  for (const [value, label] of categoryFilterOptions)
    category.append(el("option", label, { value }));
  category.value = preferences.category || "all";
  const filter = el("div", null, { className: "quick-filter" });
  filter.append(el("label", "カテゴリ", { htmlFor: category.id }), category);
  const content = el("div", null, { className: "statistics-content" });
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
    const stats = statistics(data.songs, data.performances, category.value);
    if (!stats.count) {
      content.append(
        el("p", "表示できる記録がありません。", { className: "empty" }),
        button("記録を追加", onAdd, "primary"),
      );
      return;
    }
    if (stats.firstDate)
      content.append(
        el("p", `${date(stats.firstDate)} 〜 ${date(stats.lastDate)}`, {
          className: "stats-period",
        }),
      );
    const grid = el("div", null, { className: "stats-summary" });
    grid.append(section(el("h2", "平均点"), scoreNode(stats.mean)));
    for (const [label, value, unit] of [
      ["歌唱回数", stats.count, "回"],
      ["歌った曲", stats.songCount, "曲"],
      ["歌った日数", stats.days, "日"],
    ]) {
      const count = el("p", null, { className: "stat-count" });
      count.append(el("strong", String(value)), el("small", unit));
      grid.append(section(el("h2", label), count));
    }
    content.append(grid);
    for (const [title, rows] of [
      ["ベスト3", stats.rankings.top],
      ["ワースト3", stats.rankings.worst],
    ]) {
      const box = section(el("h2", title));
      box.className = "score-ranking";
      const list = el("ol");
      for (const record of rows) {
        const song = data.songs.find((song) => song.id === record.songId);
        const row = song
          ? button("", () => onSong(song.id), "ranking-row")
          : el("div", null, { className: "ranking-row" });
        const identity = el("span", null, { className: "song-identity" });
        identity.append(
          el("strong", song?.title || record.titleCandidate || "曲名なし"),
          el(
            "small",
            song?.artist || record.artistCandidate || "アーティスト不明",
          ),
        );
        const value = el("span", null, { className: "ranking-value" });
        value.append(
          scoreNode(record.scoreMilli / 1000),
          el("small", date(record.sungDate)),
        );
        row.append(
          el("span", String(record.rank), { className: "ranking-number" }),
          identity,
          value,
        );
        const item = el("li");
        item.append(row);
        list.append(item);
      }
      if (!rows.length)
        box.append(
          el("p", "確認済みの点数がありません。", { className: "muted" }),
        );
      else box.append(list);
      content.append(box);
    }
    if (stats.pending)
      content.append(
        button(`未確認の記録 ${stats.pending}件`, onReview, "text-button"),
      );
    const chartFold = (title, key) => {
      const box = fold(title);
      box.open = preferences.charts?.[key] ?? key === "score";
      box.ontoggle = () => {
        (preferences.charts ??= {})[key] = box.open;
      };
      return box;
    };
    const distribution = chartFold("点数の分布", "score");
    distribution.append(histogram(stats.histogram));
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
    songs.append(search, sort, list);
    function paint() {
      list.replaceChildren();
      const query = search.value
        .normalize("NFKC")
        .toLocaleLowerCase("ja")
        .trim();
      const items = stats.songs
        .filter((song) =>
          (song.title + " " + song.artist)
            .normalize("NFKC")
            .toLocaleLowerCase("ja")
            .includes(query),
        )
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
        const identity = el("span", null, { className: "song-identity" });
        identity.append(
          el("span", categoryLabel(song.category), {
            className: "category category-" + (song.category || "none"),
          }),
          el("strong", song.title),
          el("small", song.artist),
        );
        title.append(identity, el("small", `${song.count}回`));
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
