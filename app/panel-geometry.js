// Locate the score panel from long bright frame edges near the large score.
// All positions are relative to detected glyph height; no photograph-specific coordinates.
export function scorePanel(image, anchor) {
  const { left, top, height: h, type } = anchor;
  const d = Math.max(2, Math.round(h * 0.025));
  const pixel = (x, y) => {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) return 0;
    const i = (y * image.width + x) * 4;
    return image.data[i + 1] * 0.7 + image.data[i + 2] * 0.3;
  };
  function line(horizontal, lo, hi, from, to) {
    const center = (from + to) / 2;
    let best = null;
    const step = Math.max(1, h / 100);
    for (let offset = lo; offset <= hi; offset += step)
      for (let slope = -0.22; slope <= 0.221; slope += 0.005) {
        let hits = 0,
          strength = 0,
          n = 0;
        for (let t = from; t <= to; t += step) {
          const v = offset + slope * (t - center),
            x = horizontal ? t : v,
            y = horizontal ? v : t;
          const a = pixel(x, y),
            b = horizontal
              ? (pixel(x, y - d) + pixel(x, y + d)) / 2
              : (pixel(x - d, y) + pixel(x + d, y)) / 2,
            contrast = a - b;
          n++;
          if (contrast > 12 && a > 100) {
            hits++;
            strength += Math.min(contrast, 70);
          }
        }
        const coverage = hits / n,
          rank = coverage + strength / n / 140;
        if (!best || rank > best.rank)
          best = { offset, slope, center, coverage, rank };
      }
    return best?.coverage > 0.6 ? best : null;
  }
  const topLine = line(
    true,
    top - h * 0.98,
    top - h * 0.35,
    left + h * 0.15,
    left + h * 3.7,
  );
  const bottom = line(
    true,
    top + h * (type === "gold" ? 2.05 : 1.35),
    top + h * (type === "gold" ? 2.65 : 1.95),
    left + h * 0.15,
    left + h * 3.7,
  );
  const start = top - h * 0.25,
    end = top + h * (type === "gold" ? 1.95 : 1.25);
  const l = line(false, left - h * 0.85, left - h * 0.2, start, end),
    r = line(false, left + h * 3.6, left + h * 4.65, start, end);
  if (!topLine || !bottom || !l || !r) return null;
  const cross = (a, b) => {
    const y =
      (a.offset + a.slope * (b.offset - a.center - b.slope * b.center)) /
      (1 - a.slope * b.slope);
    return [b.offset + b.slope * (y - b.center), y];
  };
  const corners = [
    cross(topLine, l),
    cross(topLine, r),
    cross(bottom, r),
    cross(bottom, l),
  ];
  const [tl, tr, br, bl] = corners,
    span = (tr[0] - tl[0] + br[0] - bl[0]) / 2,
    rise = (bl[1] - tl[1] + br[1] - tr[1]) / 2;
  if (
    corners.some(
      ([x, y]) =>
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        x < -0.2 * h ||
        y < -0.2 * h ||
        x > image.width + 0.2 * h ||
        y > image.height + 0.2 * h,
    ) ||
    span < 3.5 * h ||
    span > 6 * h ||
    rise < 2 * h ||
    rise > 4.2 * h ||
    span / rise < 1.1 ||
    span / rise > 2.6
  )
    return null;
  if (tr[0] <= tl[0] || br[0] <= bl[0] || bl[1] <= tl[1] || br[1] <= tr[1])
    return null;
  return { topLine, bottom, l, r, corners };
}
