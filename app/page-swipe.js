const localControl =
  "input, select, textarea, [contenteditable], [role=listbox], [data-date-swipe], nav";
const reducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const translate = (distance) => "translateX(" + distance + "px)";

export const swipeEasing = "cubic-bezier(0.25, 0.37, 0.69, 0.79)";
export const swipeDuration = 155;

export function shouldAdvanceSwipe(distance, width, elapsed) {
  const travel = Math.abs(distance);
  return (
    travel >= (width * 2) / 3 ||
    (elapsed < 250 &&
      travel >= Math.max(48, width * 0.18) &&
      travel >= elapsed * 0.55)
  );
}

export function captureSwipePage(page, top = page.getBoundingClientRect().top) {
  const content = page.isConnected ? page.cloneNode(true) : page;
  if (content !== page) {
    const selects = page.querySelectorAll("select");
    content.querySelectorAll("select").forEach((select, i) => {
      select.selectedIndex = selects[i].selectedIndex;
    });
  }
  content.removeAttribute("id");
  for (const node of content.querySelectorAll("[id]"))
    node.removeAttribute("id");
  return { content, top };
}

function createStage(bounds, current) {
  const stage = document.createElement("div");
  stage.className = "page-swipe-stage";
  stage.inert = true;
  stage.setAttribute("aria-hidden", "true");
  const top = Math.max(0, bounds.top);
  Object.assign(stage.style, {
    top: top + "px",
    left: bounds.left + "px",
    width: bounds.width + "px",
  });

  function pane(snapshot) {
    const layer = document.createElement("div");
    layer.className = "page-swipe-pane";
    snapshot.content.style.top = snapshot.top - top + "px";
    layer.append(snapshot.content);
    return layer;
  }

  const front = pane(current);
  stage.append(front);
  document.body.append(stage);
  let behind;
  let direction;
  let parallel;
  let offset = 0;
  let animations = [];

  function backFrame(distance) {
    if (parallel)
      return { transform: translate(distance - direction * bounds.width) };
    const remaining = 1 - distance / bounds.width;
    return {
      transform: translate((-bounds.width * remaining) / 3),
      filter: "brightness(" + (1 - remaining * 0.08) + ")",
    };
  }

  function position(distance) {
    offset = distance;
    front.style.transform = translate(distance);
    if (behind) Object.assign(behind.style, backFrame(distance));
  }

  return {
    draw(distance, side, route) {
      if (side !== direction) {
        behind?.remove();
        behind = route ? pane(route.preview(top)) : null;
        if (behind) stage.prepend(behind);
        parallel = !!route && !route.stacked;
        front.classList.toggle("page-swipe-card", !!behind && !parallel);
        direction = side;
      }
      position(distance);
    },
    async settle(
      advance,
      duration = advance && behind && !parallel ? 95 : swipeDuration,
    ) {
      const end = advance ? direction * bounds.width : 0;
      if (offset === end || reducedMotion()) {
        position(end);
        return;
      }
      const timing = { duration, easing: swipeEasing, fill: "forwards" };
      animations = [
        front.animate(
          [{ transform: translate(offset) }, { transform: translate(end) }],
          timing,
        ),
      ];
      if (behind) {
        animations.push(
          behind.animate([backFrame(offset), backFrame(end)], timing),
        );
      }
      await Promise.allSettled(
        animations.map((animation) => animation.finished),
      );
      position(end);
    },
    remove() {
      for (const animation of animations) animation.cancel();
      stage.remove();
    },
  };
}

export function mountPageSwipe(page, destination, onError) {
  let gesture;
  let stage;
  let pending = false;
  let suppressClickUntil = 0;

  function reset() {
    gesture = null;
    stage?.remove();
    stage = null;
  }

  async function snapBack(duration) {
    const activeStage = stage;
    gesture = null;
    await activeStage?.settle(false, duration);
    if (stage === activeStage) reset();
  }

  function open(backdrop) {
    if (
      reducedMotion() ||
      !backdrop ||
      !["detail", "day-edit"].includes(page.dataset.swipe)
    )
      return;
    reset();
    const bounds = page.getBoundingClientRect();
    stage = createStage(bounds, captureSwipePage(page));
    stage.draw(bounds.width, 1, { stacked: true, preview: () => backdrop });
    void snapBack(185);
  }

  function draw(event) {
    const dx = event.clientX - gesture.x;
    const side = Math.sign(dx);
    if (reducedMotion()) return;
    stage ??= createStage(gesture.bounds, captureSwipePage(page));
    const route = destination(side);
    const width = gesture.bounds.width;
    const distance = route ? dx : dx * 0.2;
    const limit = route ? width : 24;
    stage.draw(Math.max(-limit, Math.min(limit, distance)), side, route);
  }

  document.addEventListener("pointerdown", (event) => {
    suppressClickUntil = 0;
    if (!event.isPrimary) {
      if (gesture) void snapBack();
      return;
    }
    if (
      pending ||
      event.pointerType !== "touch" ||
      !page.dataset.swipe ||
      !event.target.closest ||
      event.target.closest(localControl)
    )
      return;
    reset();
    gesture = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      started: event.timeStamp,
      bounds: page.getBoundingClientRect(),
      locked: false,
    };
  });

  document.addEventListener("pointermove", (event) => {
    if (gesture?.id !== event.pointerId) return;
    const dx = Math.abs(event.clientX - gesture.x);
    const dy = Math.abs(event.clientY - gesture.y);
    if (!gesture.locked) {
      if (dy >= 8 && dy >= dx) {
        reset();
        return;
      }
      if (dx < 10 || dx < dy * 1.5) return;
      gesture.locked = true;
    }
    try {
      draw(event);
    } catch (error) {
      reset();
      onError(error);
    }
  });

  document.addEventListener("pointerup", async (event) => {
    if (gesture?.id !== event.pointerId) return;
    const { x, bounds, locked, started } = gesture;
    if (!locked) {
      reset();
      return;
    }
    suppressClickUntil = performance.now() + 400;
    const dx = event.clientX - x;
    const route =
      shouldAdvanceSwipe(dx, bounds.width, event.timeStamp - started) &&
      destination(Math.sign(dx));
    pending = true;
    try {
      if (route) {
        draw(event);
        gesture = null;
        if (await route.go(() => stage?.settle(true))) return;
      }
      await snapBack();
    } catch (error) {
      reset();
      onError(error);
    } finally {
      pending = false;
    }
  });
  document.addEventListener("pointercancel", (event) => {
    if (gesture?.id === event.pointerId) void snapBack();
  });
  window.addEventListener("resize", reset);
  document.addEventListener(
    "click",
    (event) => {
      if (!event.detail || performance.now() >= suppressClickUntil) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    { capture: true },
  );
  return { reset, open };
}
