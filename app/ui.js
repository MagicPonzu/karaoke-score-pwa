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
