import { validDate } from "./domain.js";
import { categoryLabel } from "./categories.js";
import { compareSingingRecency } from "./preferences.js";
import { swipeEasing } from "./page-swipe.js";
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

export function mountFoldAnimation(parent) {
  const openings = new WeakMap();
  parent.addEventListener("click", (event) => {
    if (
      event.defaultPrevented ||
      event.target.closest?.("a, button, input, select, textarea")
    )
      return;
    const summary = event.target.closest?.("summary");
    const details = summary?.parentElement;
    if (details?.tagName !== "DETAILS" || details.firstElementChild !== summary)
      return;
    openings.get(details)?.();
    if (
      details.open ||
      !details.animate ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;

    event.preventDefault();
    const closedHeight = details.getBoundingClientRect().height;
    details.classList.add("fold-opening");
    details.open = true;
    const openHeight = details.getBoundingClientRect().height;
    const animation = details.animate(
      [{ height: closedHeight + "px" }, { height: openHeight + "px" }],
      { duration: 155, easing: swipeEasing },
    );
    function stop() {
      if (openings.get(details) !== stop) return;
      openings.delete(details);
      details.classList.remove("fold-opening");
      details.removeEventListener("toggle", onToggle);
      animation.cancel();
    }
    function onToggle() {
      if (!details.open) stop();
    }
    openings.set(details, stop);
    details.addEventListener("toggle", onToggle);
    animation.onfinish = stop;
    animation.oncancel = stop;
  });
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
export function latestSinging(records) {
  return records.reduce(
    (latest, p) =>
      p.sungDate &&
      validDate(p.sungDate) &&
      (!latest || compareSingingRecency(p, latest) < 0)
        ? p
        : latest,
    null,
  );
}
function compareRecentSongs(a, b, sort) {
  const left = a.lastSinging ?? latestSinging(a.ps),
    right = b.lastSinging ?? latestSinging(b.ps);
  if (!left || !right) return Number(!left) - Number(!right);
  return sort === "recent"
    ? compareSingingRecency(left, right)
    : compareSingingRecency(right, left);
}
export function compareSongRows(a, b, sort) {
  return (
    (sort === "recent" || sort === "oldest"
      ? compareRecentSongs(a, b, sort)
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
