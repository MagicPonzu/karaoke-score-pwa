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
