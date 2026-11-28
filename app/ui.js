import { validDate } from "./domain.js";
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

export function fold(title) {
  const node = el("details", null, { className: "fold" });
  node.append(el("summary", title));
  return node;
}
export function help(text, label) {
  const node = el("span", null, { className: "help" });
  const toggle = el("button", "?", {
    type: "button",
    className: "help-button",
  });
  const panel = el("span", text, { hidden: true, className: "help-panel" });
  toggle.setAttribute("aria-label", label + "の説明");
  toggle.setAttribute("aria-expanded", "false");
  const close = () => {
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
  };
  toggle.onclick = () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
  };
  node.onkeydown = (event) => {
    if (event.key === "Escape") {
      close();
      toggle.focus();
    }
  };
  node.append(toggle, panel);
  return node;
}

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
