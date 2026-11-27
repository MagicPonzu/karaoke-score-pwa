import { el } from "./ui.js";
const normalize = (value) =>
  value
    .normalize("NFKC")
    .toLocaleLowerCase("ja")
    .replace(/[ァ-ヶ]/gu, (character) =>
      String.fromCharCode(character.charCodeAt(0) - 0x60),
    )
    .replace(/\s+/gu, "");
export function suggestedSongs(songs, title, limit = 8) {
  const query = normalize(title);
  if (!query) return [];
  return songs
    .filter((song) => normalize(song.title).includes(query))
    .sort(
      (a, b) =>
        Number(!normalize(a.title).startsWith(query)) -
          Number(!normalize(b.title).startsWith(query)) ||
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
  const box = el("div", null, { className: "song-suggestions" });
  const note = el("p", "登録済みの曲名を途中まで入力すると候補が出ます。", {
    id: "song-suggestion-note",
    className: "muted",
  });
  const list = el("div", null, { id: "song-suggestion-list", hidden: true });
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "登録済みの曲");
  const status = el("p", "", {
    id: "song-suggestion-status",
    role: "status",
    className: "muted",
  });
  title.setAttribute("role", "combobox");
  title.setAttribute("aria-autocomplete", "list");
  title.setAttribute("aria-controls", list.id);
  title.setAttribute("aria-expanded", "false");
  title.setAttribute("autocomplete", "off");
  title.setAttribute(
    "aria-describedby",
    [title.getAttribute("aria-describedby"), note.id, status.id]
      .filter(Boolean)
      .join(" "),
  );
  box.append(note, list, status);
  title.after(box);
  let options = [],
    active = -1,
    automaticArtist = songs.some(
      (song) =>
        normalize(song.title) === normalize(title.value) &&
        song.artist === artist.value,
    )
      ? artist.value
      : null;
  const close = () => {
    list.hidden = true;
    title.setAttribute("aria-expanded", "false");
    title.removeAttribute("aria-activedescendant");
    active = -1;
  };
  function fillArtist() {
    const artists = exactSongArtists(songs, title.value);
    if (
      artists.length === 1 &&
      (!artist.value.trim() || artist.value === automaticArtist)
    ) {
      artist.value = artists[0];
      automaticArtist = artists[0];
      status.textContent = "登録済みの曲からアーティストを入力しました。";
    } else {
      if (automaticArtist !== null && artist.value === automaticArtist) {
        artist.value = "";
        automaticArtist = null;
      }
      status.textContent =
        artists.length > 1
          ? "同じ曲名に複数のアーティストがあります。候補から選んでください。"
          : "";
    }
  }
  function select(song) {
    title.value = song.title;
    artist.value = song.artist;
    automaticArtist = song.artist;
    close();
    status.textContent = "曲名とアーティストを入力しました。";
    onChange();
  }
  function draw() {
    options = suggestedSongs(songs, title.value);
    active = -1;
    list.replaceChildren();
    title.removeAttribute("aria-activedescendant");
    options.forEach((song, i) => {
      const option = el("button", `${song.title} / ${song.artist}`, {
        type: "button",
        id: `song-option-${i}`,
        tabIndex: -1,
      });
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      option.onpointerdown = (event) => event.preventDefault();
      option.onclick = () => select(song);
      list.append(option);
    });
    list.hidden = options.length === 0;
    title.setAttribute("aria-expanded", String(options.length > 0));
  }
  title.addEventListener("input", (event) => {
    if (event.isComposing) return;
    fillArtist();
    draw();
  });
  title.addEventListener("compositionend", () => {
    fillArtist();
    draw();
  });
  title.addEventListener("focus", draw);
  title.addEventListener("blur", close);
  artist.addEventListener("input", () => {
    automaticArtist = null;
    status.textContent = "";
  });
  title.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === "Tab") {
      close();
      return;
    }
    if (event.key === "Enter" && !list.hidden && active >= 0) {
      event.preventDefault();
      select(options[active]);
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
    title.setAttribute("aria-activedescendant", list.children[active].id);
    list.children[active].scrollIntoView({ block: "nearest" });
  });
}
