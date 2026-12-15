import {
  confirmedScoreMean,
  dailyScoreDistributions,
  recordsByDay,
} from "./statistics.js";
import { scoreBoxPlot } from "./score-trend.js";
import { el, button, scoreNode, songIdentity } from "./ui.js";
import {
  shouldAdvanceSwipe,
  swipeDuration,
  swipeEasing,
} from "./page-swipe.js";

const date = (value) => value.replaceAll("-", "/");

export function mountDailyRecords(
  parent,
  data,
  { selectedDate, onSelect, onRecord, onAdd },
) {
  const days = recordsByDay(data.performances);
  if (!days.length) {
    parent.append(
      el(
        "p",
        data.performances.length
          ? "日付のある記録がありません。"
          : "まだ記録がありません。",
        { className: "empty" },
      ),
      button("記録を追加", onAdd, "primary"),
    );
    return;
  }

  const box = el("div", null, { className: "daily-records" });
  const songsById = new Map(data.songs.map((song) => [song.id, song]));
  const indexByDate = new Map(days.map((day, i) => [day.date, i]));
  const picker = el("select", null, { id: "record-day" });
  for (const day of days)
    picker.append(el("option", date(day.date), { value: day.date }));
  const controls = el("div", null, { className: "quick-filter" });
  controls.append(el("label", "歌唱日", { htmlFor: picker.id }), picker);
  const totals = el("div", null, { className: "daily-totals", role: "status" });
  const count = el("span", null, { className: "muted" });
  const summary = el("div", null, { className: "daily-swipe" });

  const plot = scoreBoxPlot(
    dailyScoreDistributions(data.songs, data.performances),
    confirmedScoreMean(data.performances),
    { onSelect: (day) => choose(indexByDate.get(day)) },
  );
  const panelFor = (index) => {
    const day = days[index];
    const panel = el("div", null, { className: "daily-day" });
    const list = el("div", null, { className: "song-list" });
    for (const record of day.records) {
      const song = songsById.get(record.songId) || {
        title: record.titleCandidate || "曲名なし",
        artist: record.artistCandidate || "",
      };
      const row = button("", () => onRecord(record.id), "song");
      row.dataset.dayRecordId = record.id;
      const values = el("span", null, { className: "song-values" });
      values.append(
        record.status === "confirmed"
          ? scoreNode(record.scoreMilli / 1000)
          : el("small", "確認待ち"),
      );
      row.append(songIdentity(song, { showCategory: true }), values);
      list.append(row);
    }
    panel.append(list);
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
  function choose(index) {
    resetSwipe();
    const day = days[index];
    picker.selectedIndex = index;
    plot.selectDate?.(day.date);
    onSelect(day.date);
    const score = el("div", null, { className: "daily-score-line" });
    score.append(scoreNode(day.mean, "daily-score"));
    if (day.mean !== null) score.append(el("span", "点"));
    totals.replaceChildren(
      el("span", "平均点", { className: "metric-label" }),
      score,
    );
    count.textContent = day.songCount + "曲";
    current = panelFor(index);
    summary.replaceChildren(current);
  }
  picker.onchange = () => choose(picker.selectedIndex);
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
  box.onpointerdown = (event) => {
    if (!event.isPrimary || animations.length) return;
    swiped = false;
    if (
      event.pointerType === "touch" &&
      event.target.closest("[data-date-swipe]") &&
      !event.target.closest("select")
    )
      touchStart = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        started: event.timeStamp,
        width: summary.clientWidth,
      };
  };
  box.onpointercancel = (event) => {
    if (touchStart?.id !== event.pointerId) return;
    touchStart = null;
    resetSwipe();
  };
  box.onpointermove = (event) => {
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
  box.onpointerup = (event) => {
    if (touchStart?.id !== event.pointerId) return;
    const { x, width, started } = touchStart;
    touchStart = null;
    if (!swiped) return;
    const dx = event.clientX - x;
    const direction = dx > 0 ? -1 : 1;
    const advance =
      preview &&
      previewIndex === picker.selectedIndex - direction &&
      shouldAdvanceSwipe(dx, width, event.timeStamp - started);
    const settle = () => {
      if (advance) {
        const previousScroll = window.scrollY;
        const shorter = preview.offsetHeight < current.offsetHeight;
        choose(previewIndex);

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
      } else resetSwipe();
    };
    if (
      !current.animate ||
      globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      settle();
      return;
    }
    const timing = {
      duration: swipeDuration,
      easing: swipeEasing,
      fill: "forwards",
    };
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
  box.addEventListener(
    "click",
    (event) => {
      if (!swiped || !event.detail) return;
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true },
  );
  const listHeader = el("div", null, { className: "daily-list-heading" });
  listHeader.append(el("h2", "歌った曲"), count);
  const dateSwipe = el("div");
  dateSwipe.dataset.dateSwipe = "";
  dateSwipe.append(listHeader, summary);
  box.append(totals, controls, plot.element, dateSwipe);
  choose(indexByDate.get(selectedDate) ?? 0);
  parent.append(box);
}
