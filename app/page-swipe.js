const localControl =
  "input, select, textarea, [contenteditable], [role=listbox], .daily-records, nav";
const reducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const translate = (distance) => "translateX(" + distance + "px)";

export function mountPageSwipe(page, destination, onError) {
  let gesture;
  let offset = 0;
  let animation;
  let pending = false;
  let suppressClickUntil = 0;

  function reset() {
    gesture = null;
    animation?.cancel();
    offset = 0;
    page.style.transform = "";
  }

  function settle(from) {
    reset();
    if (from && !reducedMotion())
      animation = page.animate(
        [{ transform: translate(from) }, { transform: "none" }],
        { duration: 180, easing: "ease-out" },
      );
  }

  document.addEventListener("pointerdown", (event) => {
    suppressClickUntil = 0;
    if (!event.isPrimary) {
      settle(offset);
      return;
    }
    if (
      pending ||
      event.pointerType !== "touch" ||
      !page.dataset.swipe ||
      event.target.closest(localControl)
    )
      return;
    reset();
    gesture = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      width: page.clientWidth,
      locked: false,
    };
  });

  document.addEventListener("pointermove", (event) => {
    if (gesture?.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = Math.abs(event.clientY - gesture.y);
    if (!gesture.locked) {
      if (dy >= 8 && dy >= Math.abs(dx)) {
        reset();
        return;
      }
      if (Math.abs(dx) < 10 || Math.abs(dx) < dy * 1.5) return;
      gesture.locked = true;
    }
    if (!reducedMotion()) {
      const available = destination(Math.sign(dx));
      const limit = available ? gesture.width * 0.5 : 24;
      offset = Math.max(-limit, Math.min(limit, available ? dx : dx * 0.2));
      page.style.transform = translate(offset);
    }
  });

  document.addEventListener("pointerup", async (event) => {
    if (gesture?.id !== event.pointerId) return;
    const { x, width, locked } = gesture;
    const dx = event.clientX - x;
    const direction = Math.sign(dx);
    const dragOffset = offset;
    gesture = null;
    if (!locked) return;
    suppressClickUntil = performance.now() + 400;
    const go =
      Math.abs(dx) >= Math.max(48, width * 0.18) && destination(direction);
    if (!go) {
      settle(dragOffset);
      return;
    }
    pending = true;
    try {
      reset();
      if (await go()) settle(-direction * Math.min(width * 0.45, 220));
      else settle(dragOffset);
    } catch (error) {
      reset();
      onError(error);
    } finally {
      pending = false;
    }
  });
  document.addEventListener("pointercancel", (event) => {
    if (gesture?.id === event.pointerId) settle(offset);
  });
  document.addEventListener(
    "click",
    (event) => {
      if (!event.detail || performance.now() >= suppressClickUntil) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    { capture: true },
  );
  return reset;
}
