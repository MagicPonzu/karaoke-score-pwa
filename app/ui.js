import { validDate } from "./domain.js";
import { categoryLabel } from "./categories.js";
export function el(tag, text = null, props = {}) {
  const node = document.createElement(tag);
  if (text !== null) node.textContent = text;
  Object.assign(node, props);
  return node;
}
export function button(text, action, className = "", onError = () => {}) {
  const node = el("button", text, { className, type: "button" });
  node.onclick = async () => {
    if (node.disabled) return;
    node.disabled = true;
    try {
      await action();
    } catch (error) {
      onError(error);
    } finally {
      node.disabled = false;
    }
  };
  return node;
}
export function section(...children) {
  const node = el("section");
  node.append(...children);
  return node;
}
export function lineIcon(path) {
  const ns = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(ns, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("focusable", "false");
  const line = document.createElementNS(ns, "path");
  line.setAttribute("d", path);
  icon.append(line);
  return icon;
}

export function fold(title) {
  const node = el("details", null, { className: "fold" });
  node.append(el("summary", title));
  return node;
}

export function songIdentity(
  { title, artist, category },
  { showCategory = false } = {},
) {
  const node = el("span", null, { className: "song-identity" });
  if (showCategory && category)
    node.append(
      el("span", categoryLabel(category), {
        className: `category category-${category}`,
      }),
    );
  node.append(el("strong", title), el("small", artist));
  return node;
}

export const searchKey = (value) =>
  value.normalize("NFKC").toLocaleLowerCase("ja").trim();

export function scoreNode(value, className = "") {
  const node = el("span", null, { className: "score " + className });
  if (value === null) node.textContent = "—";
  else {
    const [whole, fraction] = value.toFixed(3).split(".");
    node.append(
      document.createTextNode(whole),
      el("span", "." + fraction, { className: "score-fraction" }),
    );
  }
  return node;
}
export function latestSungDate(records) {
  return records.reduce(
    (latest, p) =>
      p.sungDate && validDate(p.sungDate) && (!latest || p.sungDate > latest)
        ? p.sungDate
        : latest,
    null,
  );
}
function compareDates(a, b, sort) {
  const left = a.lastSungDate ?? latestSungDate(a.ps),
    right = b.lastSungDate ?? latestSungDate(b.ps);
  if (!left || !right) return Number(!left) - Number(!right);
  return sort === "recent"
    ? right.localeCompare(left)
    : left.localeCompare(right);
}
export function compareSongRows(a, b, sort) {
  return (
    (sort === "recent" || sort === "oldest"
      ? compareDates(a, b, sort)
      : sort === "count"
        ? b.ps.length - a.ps.length
        : sort === "score"
          ? (b.avg ?? -1) - (a.avg ?? -1)
          : 0) ||
    a.artist.localeCompare(b.artist, "ja") ||
    a.title.localeCompare(b.title, "ja") ||
    a.id.localeCompare(b.id)
  );
}
