import { key } from "./domain.js";
import { el } from "./ui.js";

const suggestionLimit = 8;
const normalize = (value) =>
  value
    .normalize("NFKC")
    .toLocaleLowerCase("ja")
    .replace(/[ァ-ヶ]/gu, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s+/gu, "");
export function suggestedNames(
  songs,
  query,
  field = "title",
  { limit = suggestionLimit, relatedTo = "" } = {},
) {
  const term = normalize(query);
  const counterpart = normalize(relatedTo);
  if (!term && !counterpart) return [];
  const otherField = field === "title" ? "artist" : "title";
  const related = new Set(
    counterpart
      ? songs
          .filter((song) => normalize(song[otherField]) === counterpart)
          .map((song) => song[field])
      : [],
  );
  return [...new Set(songs.map((song) => song[field]))]
    .map((name) => ({ name, key: normalize(name) }))
    .filter(({ name, key }) => (term ? key.includes(term) : related.has(name)))
    .sort(
      (a, b) =>
        Number(related.has(b.name)) - Number(related.has(a.name)) ||
        Number(!a.key.startsWith(term)) - Number(!b.key.startsWith(term)) ||
        a.name.localeCompare(b.name, "ja"),
    )
    .slice(0, limit)
    .map(({ name }) => name);
}
export function knownSongTitle(songs, title, artist) {
  const matches = songs.filter(
    (song) =>
      normalize(song.title) === normalize(title) && song.artist === artist,
  );
  return matches.length === 1 ? matches[0].title : title;
}
function popularNames(songs, songCounts, field, artist) {
  if (field === "title" && !artist.trim()) return [];
  const artistKey = key("", artist);
  const counts = new Map();
  for (const song of songs) {
    if (field === "title" && key("", song.artist) !== artistKey) continue;
    const name = song[field];
    const count = songCounts.get(song.id);
    if (name && count) counts.set(name, (counts.get(name) ?? 0) + count);
  }
  return [...counts]
    .sort(
      ([a, aCount], [b, bCount]) => bCount - aCount || a.localeCompare(b, "ja"),
    )
    .slice(0, suggestionLimit)
    .map(([name]) => name);
}
export function mountSongSuggestions({
  title,
  artist,
  songs,
  performances,
  onChange,
}) {
  const songCounts = new Map();
  for (const { songId } of performances ?? []) {
    songCounts.set(songId, (songCounts.get(songId) ?? 0) + 1);
  }
  const controls = [];
  const select = (name, control) => {
    control.input.value = name;
    controls.forEach((item) => item.close());
    // Restore the input after touch-induced blur without reopening its suggestions.
    control.suppressFocus = true;
    control.input.focus({ preventScroll: true });
    control.suppressFocus = false;
    control.status.textContent = control.label + "を入力しました。";
    onChange();
  };
  for (const [field, input, label] of [
    ["title", title, "曲名"],
    ["artist", artist, "アーティスト"],
  ]) {
    const box = el("div", null, { className: "song-suggestions" });
    const list = el("div", null, {
      id: `${input.id}-suggestions`,
      hidden: true,
    });
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", label + "の候補");
    const status = el("span", "", {
      id: `${input.id}-suggestion-status`,
      className: "sr-only",
      role: "status",
    });
    box.append(list, status);
    input.after(box);
    for (const [key, value] of Object.entries({
      role: "combobox",
      "aria-autocomplete": "list",
      "aria-controls": list.id,
      "aria-expanded": "false",
      autocomplete: "off",
    }))
      input.setAttribute(key, value);
    input.setAttribute(
      "aria-describedby",
      [input.getAttribute("aria-describedby"), status.id]
        .filter(Boolean)
        .join(" "),
    );
    let options = [],
      active = -1,
      pointer = null;
    const control = {
      input,
      label,
      status,
      suppressFocus: false,
      close: () => {
        list.hidden = true;
        input.setAttribute("aria-expanded", "false");
        input.removeAttribute("aria-activedescendant");
        active = -1;
        pointer = null;
      },
    };
    controls.push(control);
    const draw = () => {
      controls
        .filter((item) => item !== control)
        .forEach((item) => item.close());
      options =
        performances && input.value === ""
          ? popularNames(songs, songCounts, field, artist.value)
          : suggestedNames(songs, input.value, field, {
              relatedTo: (field === "title" ? artist : title).value,
            });
      active = -1;
      input.removeAttribute("aria-activedescendant");
      list.replaceChildren();
      options.forEach((name, i) => {
        const option = el("button", null, {
          type: "button",
          id: `${input.id}-option-${i}`,
          tabIndex: -1,
        });
        option.append(el("strong", name));
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", "false");
        // Keep options alive through blur → pointerup → click on touch screens.
        // Do not prevent touch scrolling; a cancelled or moved pointer never selects.
        let handled = false;
        option.onpointerdown = (event) => {
          handled = false;
          pointer = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            moved: false,
          };
          option.setPointerCapture?.(event.pointerId);
        };
        option.onmousedown = (event) => event.preventDefault();
        option.onpointermove = (event) => {
          if (
            pointer?.id === event.pointerId &&
            Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) >
              10
          )
            pointer.moved = true;
        };
        option.onpointercancel = () => {
          handled = true;
          control.close();
        };
        option.onpointerup = (event) => {
          if (pointer?.id !== event.pointerId) return;
          const moved =
            pointer.moved ||
            Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) >
              10;
          handled = true;
          pointer = null;
          if (!moved) select(name, control);
          else control.close();
        };
        option.onclick = () => {
          if (!handled) select(name, control);
          handled = false;
        };
        list.append(option);
      });
      list.hidden = !options.length;
      input.setAttribute("aria-expanded", String(!!options.length));
    };
    const changed = () => {
      status.textContent = "";
      draw();
    };
    input.addEventListener("input", (event) => {
      if (!event.isComposing) changed();
    });
    input.addEventListener("compositionend", changed);
    input.addEventListener("focus", () => {
      if (!control.suppressFocus) draw();
    });
    input.addEventListener("blur", (event) => {
      if (!pointer && !list.contains(event.relatedTarget)) control.close();
    });
    list.addEventListener("focusout", (event) => {
      if (
        !pointer &&
        event.relatedTarget !== input &&
        !list.contains(event.relatedTarget)
      )
        control.close();
    });
    // A pointer released outside the option must not leave a stale open list.
    box.addEventListener("pointerleave", () => {
      if (pointer) pointer.moved = true;
    });
    input.addEventListener("keydown", (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        event.preventDefault();
        control.close();
        return;
      }
      if (event.key === "Tab") {
        control.close();
        return;
      }
      if (event.key === "Enter" && !list.hidden && active >= 0) {
        event.preventDefault();
        select(options[active], control);
        return;
      }
      if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
      if (list.hidden) draw();
      if (!options.length) return;
      event.preventDefault();
      active =
        active < 0
          ? event.key === "ArrowDown"
            ? 0
            : options.length - 1
          : Math.max(
              0,
              Math.min(
                options.length - 1,
                active + (event.key === "ArrowDown" ? 1 : -1),
              ),
            );
      [...list.children].forEach((option, i) =>
        option.setAttribute("aria-selected", String(i === active)),
      );
      input.setAttribute("aria-activedescendant", list.children[active].id);
      list.children[active].scrollIntoView({ block: "nearest" });
    });
  }
}

// OCR compares only the user's existing catalog; no network requests or OCR reruns.
function nameSimilarity(left, right) {
  const a = normalize(left).slice(0, 160),
    b = normalize(right).slice(0, 160);
  if (!a || !b) return 0;
  if (a === b) return 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++)
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + Number(a[i - 1] !== b[j - 1]),
      );
    previous = current;
  }
  return 1 - previous[b.length] / Math.max(a.length, b.length);
}
export function ocrSongCandidates(
  songs,
  title,
  artist,
  limit = 3,
  observations = null,
) {
  const titles = [title, ...(observations?.titles || [])]
      .filter(Boolean)
      .slice(0, 5),
    artists = [artist, ...(observations?.artists || [])]
      .filter(Boolean)
      .slice(0, 5);
  const query = normalize(titles[0] || "");
  if (!query) return [];
  return songs
    .map((song) => {
      const titleScore = Math.max(
          ...titles.map((value) => nameSimilarity(value, song.title)),
        ),
        artistScore = Math.max(
          0,
          ...artists.map((value) => nameSimilarity(value, song.artist)),
        );
      return {
        song,
        titleScore,
        artistScore,
        score: titleScore * 0.8 + artistScore * 0.2,
      };
    })
    .filter(
      (item) =>
        item.titleScore === 1 ||
        (query.length >= 4 &&
          item.titleScore >= 0.65 &&
          (!artist || item.artistScore >= 0.3)) ||
        (query.length >= 2 && item.titleScore >= 0.5 && item.artistScore === 1),
    )
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.titleScore - a.titleScore ||
        a.song.title.localeCompare(b.song.title, "ja") ||
        a.song.artist.localeCompare(b.song.artist, "ja"),
    )
    .slice(0, Math.max(0, limit))
    .map((item) => item.song);
}
export function exactRegisteredSong(songs, title, artist) {
  if (!normalize(title) || !normalize(artist)) return null;
  const matches = songs.filter(
    (song) =>
      normalize(song.title) === normalize(title) &&
      song.artist === artist.trim(),
  );
  return matches.length === 1 ? matches[0] : null;
}

export function ocrNameObservations(reading) {
  const found = { title: [], artist: [] };
  const visit = (value, depth = 0) => {
    if (!value || typeof value !== "object" || depth > 7) return;
    for (const field of ["title", "artist"]) {
      if (Array.isArray(value[field]))
        for (const item of value[field]) {
          if (
            item &&
            (item.confidence ?? 0) >= 40 &&
            typeof (item.value || item.text) === "string"
          )
            found[field].push({
              value: item.value || item.text,
              confidence: item.confidence,
            });
        }
    }
    for (const key of [
      "diagnostics",
      "legacy",
      "modern",
      "preview",
      "detail",
      "results",
    ])
      if (value[key]) visit(value[key], depth + 1);
  };
  visit(reading);
  const select = (items) => {
    const seen = new Set();
    return items
      .sort((a, b) => b.confidence - a.confidence)
      .filter((item) => {
        const key = normalize(item.value);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 4)
      .map((item) => item.value);
  };
  return { titles: select(found.title), artists: select(found.artist) };
}
