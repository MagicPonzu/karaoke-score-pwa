import { el } from "./ui.js";
const normalize = (value) =>
  value
    .normalize("NFKC")
    .toLocaleLowerCase("ja")
    .replace(/[ァ-ヶ]/gu, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s+/gu, "");
export function suggestedSongs(songs, query, limit = 8, field = "title") {
  const term = normalize(query);
  if (!term) return [];
  return songs
    .filter((song) => normalize(song[field]).includes(term))
    .sort(
      (a, b) =>
        Number(!normalize(a[field]).startsWith(term)) -
          Number(!normalize(b[field]).startsWith(term)) ||
        a.title.localeCompare(b.title, "ja") ||
        a.artist.localeCompare(b.artist, "ja"),
    )
    .slice(0, limit);
}
export function exactSongArtists(songs, title) {
  const query = normalize(title);
  return query
    ? [
        ...new Set(
          songs
            .filter((song) => normalize(song.title) === query)
            .map((song) => song.artist),
        ),
      ]
    : [];
}
export function knownSongTitle(songs, title, artist) {
  const matches = songs.filter(
    (song) =>
      normalize(song.title) === normalize(title) && song.artist === artist,
  );
  return matches.length === 1 ? matches[0].title : title;
}
export function mountSongSuggestions({ title, artist, songs, onChange }) {
  let automaticArtist = songs.some(
    (song) =>
      normalize(song.title) === normalize(title.value) &&
      song.artist === artist.value,
  )
    ? artist.value
    : null;
  const controls = [];
  const select = (song, control) => {
    title.value = song.title;
    artist.value = song.artist;
    automaticArtist = song.artist;
    controls.forEach((item) => item.close());
    // Restore the input after touch-induced blur without reopening its suggestions.
    control.suppressFocus = true;
    control.input.focus({ preventScroll: true });
    control.suppressFocus = false;
    control.status.textContent = "曲名とアーティストを入力しました。";
    onChange();
  };
  for (const [field, input] of [
    ["title", title],
    ["artist", artist],
  ]) {
    const box = el("div", null, { className: "song-suggestions" });
    const list = el("div", null, {
      id: `${input.id}-suggestions`,
      hidden: true,
    });
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "登録済みの曲");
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
      options = suggestedSongs(songs, input.value, 8, field);
      active = -1;
      input.removeAttribute("aria-activedescendant");
      list.replaceChildren();
      options.forEach((song, i) => {
        const option = el("button", null, {
          type: "button",
          id: `${input.id}-option-${i}`,
          tabIndex: -1,
        });
        option.append(el("strong", song.title), el("small", song.artist));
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
          if (!moved) select(song, control);
          else control.close();
        };
        option.onclick = () => {
          if (!handled) select(song, control);
          handled = false;
        };
        list.append(option);
      });
      list.hidden = !options.length;
      input.setAttribute("aria-expanded", String(!!options.length));
    };
    const changed = () => {
      status.textContent = "";
      if (field === "title") {
        const artists = exactSongArtists(songs, title.value);
        if (
          artists.length === 1 &&
          (!artist.value.trim() || artist.value === automaticArtist)
        ) {
          artist.value = artists[0];
          automaticArtist = artists[0];
          status.textContent = "アーティストを入力しました。";
        } else {
          if (automaticArtist !== null && artist.value === automaticArtist)
            artist.value = "";
          automaticArtist = null;
          if (artists.length > 1)
            status.textContent =
              "同じ曲名に複数のアーティストがあります。候補から選んでください。";
        }
      } else automaticArtist = null;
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
