const cross = (a, b, c) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
function convexHull(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (ps) => {
    const h = [];
    for (const p of ps) {
      while (h.length > 1 && cross(h.at(-2), h.at(-1), p) <= 0) h.pop();
      h.push(p);
    }
    return h;
  };
  const a = half(sorted),
    b = half(sorted.reverse());
  return a.slice(0, -1).concat(b.slice(0, -1));
}
const area = (ps) =>
  Math.abs(
    ps.reduce((n, p, i) => {
      const q = ps[(i + 1) % ps.length];
      return n + p[0] * q[1] - p[1] * q[0];
    }, 0),
  ) / 2;
const length = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function fitLine(points) {
  if (points.length < 4) return null;
  const cx = points.reduce((n, p) => n + p[0], 0) / points.length,
    cy = points.reduce((n, p) => n + p[1], 0) / points.length;
  let xx = 0,
    xy = 0,
    yy = 0;
  for (const [x, y] of points) {
    xx += (x - cx) ** 2;
    xy += (x - cx) * (y - cy);
    yy += (y - cy) ** 2;
  }
  const theta = 0.5 * Math.atan2(2 * xy, xx - yy);
  return { x: cx, y: cy, dx: Math.cos(theta), dy: Math.sin(theta) };
}
function intersect(a, b) {
  const d = a.dx * b.dy - a.dy * b.dx;
  if (Math.abs(d) < 0.1) return null;
  const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / d;
  return [a.x + t * a.dx, a.y + t * a.dy];
}
function fitQuadrilateral(points) {
  const hull = convexHull(points);
  if (hull.length < 4) return null;
  let corners = [...hull];
  while (corners.length > 4) {
    let least = Infinity,
      index = 0;
    for (let i = 0; i < corners.length; i++) {
      const loss = Math.abs(
        cross(
          corners[(i + corners.length - 1) % corners.length],
          corners[i],
          corners[(i + 1) % corners.length],
        ),
      );
      if (loss < least) {
        least = loss;
        index = i;
      }
    }
    corners.splice(index, 1);
  }
  const coverage = area(corners) / area(hull);
  if (coverage < 0.88) return null;
  let first = 0;
  for (let i = 1; i < 4; i++)
    if (corners[i][0] + corners[i][1] < corners[first][0] + corners[first][1])
      first = i;
  corners = corners.slice(first).concat(corners.slice(0, first));
  const lines = corners.map((p, i) => {
    const q = corners[(i + 1) % 4],
      dx = q[0] - p[0],
      dy = q[1] - p[1],
      l = length(p, q);
    return fitLine(
      points.filter((r) => {
        const t = ((r[0] - p[0]) * dx + (r[1] - p[1]) * dy) / (l * l);
        return t > 0.08 && t < 0.92 && Math.abs(cross(p, q, r)) / l < l * 0.025;
      }),
    );
  });
  if (lines.every(Boolean)) {
    const refined = lines.map((line, i) => intersect(lines[(i + 3) % 4], line));
    if (
      refined.every(Boolean) &&
      area(refined) / area(corners) > 0.9 &&
      area(refined) / area(corners) < 1.12
    )
      corners = refined;
  }
  const lengths = corners.map((p, i) => length(p, corners[(i + 1) % 4])),
    aspect = (lengths[0] + lengths[2]) / (lengths[1] + lengths[3]);
  if (
    aspect < 1.15 ||
    aspect > 2.6 ||
    Math.min(lengths[0], lengths[2]) / Math.max(lengths[0], lengths[2]) < 0.5 ||
    Math.min(lengths[1], lengths[3]) / Math.max(lengths[1], lengths[3]) < 0.5
  )
    return null;
  for (let i = 0; i < 4; i++) {
    const p = corners[(i + 3) % 4],
      q = corners[i],
      r = corners[(i + 1) % 4];
    const cosine =
      ((p[0] - q[0]) * (r[0] - q[0]) + (p[1] - q[1]) * (r[1] - q[1])) /
      (length(p, q) * length(q, r));
    if (Math.abs(cosine) > 0.7) return null;
  }
  return { corners, coverage, aspect };
}

// Pixel-only processing shared by Canvas in the PWA and the local test runner.
export function detectScreen(
  { data, width, height, channels = 4 },
  mode = "color",
  smooth = false,
  { portraitCrop = false } = {},
) {
  const step = Math.max(1, Math.floor(width / 900)),
    w = Math.ceil(width / step),
    h = Math.ceil(height / step),
    mask = new Uint8Array(w * h),
    seen = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i =
        (Math.min(height - 1, y * step) * width +
          Math.min(width - 1, x * step)) *
        channels;
      let r = data[i],
        g = data[i + 1],
        b = data[i + 2];
      if (smooth && x > 0 && x < w - 1 && y > 0 && y < h - 1) {
        const radius = Math.min(step, width - 1 - x * step);
        const row = Math.min(step, height - 1 - y * step) * width;
        for (const offset of [-radius, radius, -row, row]) {
          const j = i + offset * channels;
          r += data[j];
          g += data[j + 1];
          b += data[j + 2];
        }
        r /= 5;
        g /= 5;
        b /= 5;
      }
      const max = Math.max(r, g, b),
        min = Math.min(r, g, b);
      mask[y * w + x] = (
        mode === "blue"
          ? b > 70 && b > r * 1.18 && b > g * 1.1
          : max > 75 && max - min > 45
      )
        ? 1
        : 0;
    }
  let best = [];
  const queue = new Int32Array(w * h);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    let first = 0,
      last = 1;
    queue[0] = i;
    seen[i] = 1;
    while (first < last) {
      const k = queue[first++],
        x = k % w,
        y = Math.floor(k / w);
      for (const n of [
        x > 0 ? k - 1 : -1,
        x < w - 1 ? k + 1 : -1,
        y > 0 ? k - w : -1,
        y < h - 1 ? k + w : -1,
      ])
        if (n >= 0 && mask[n] && !seen[n]) {
          seen[n] = 1;
          queue[last++] = n;
        }
    }
    if (last > best.length) best = Array.from(queue.subarray(0, last));
  }
  if (best.length < w * h * 0.008) return null;
  const rowMin = new Int32Array(h).fill(w),
    rowMax = new Int32Array(h).fill(-1),
    colMin = new Int32Array(w).fill(h),
    colMax = new Int32Array(w).fill(-1);
  for (const k of best) {
    const x = k % w,
      y = Math.floor(k / w);
    rowMin[y] = Math.min(rowMin[y], x);
    rowMax[y] = Math.max(rowMax[y], x);
    colMin[x] = Math.min(colMin[x], y);
    colMax[x] = Math.max(colMax[x], y);
  }
  const points = [];
  for (let y = 0; y < h; y++)
    if (rowMax[y] >= 0)
      points.push([rowMin[y] * step, y * step], [rowMax[y] * step, y * step]);
  for (let x = 0; x < w; x++)
    if (colMax[x] >= 0)
      points.push([x * step, colMin[x] * step], [x * step, colMax[x] * step]);
  const fitted = fitQuadrilateral(points);
  const minHeight = portraitCrop ? Math.max(24, width * 0.065) : height * 0.08;
  if (
    fitted &&
    Math.abs(fitted.corners[1][0] - fitted.corners[0][0]) > width * 0.12 &&
    Math.abs(fitted.corners[3][1] - fitted.corners[0][1]) > minHeight
  ) {
    Object.defineProperty(fitted.corners, "fitted", { value: true });
    return fitted.corners;
  }
  if (best.length < w * h * 0.08) return null;
  const extreme = (fn) => points.reduce((a, b) => (fn(b) > fn(a) ? b : a));
  const corners = [
    extreme((p) => -p[0] - p[1]),
    extreme((p) => p[0] - p[1]),
    extreme((p) => p[0] + p[1]),
    extreme((p) => -p[0] + p[1]),
  ];
  const [tl, tr, br, bl] = corners;
  if (tr[0] - tl[0] < width * 0.25 || bl[1] - tl[1] < height * 0.2) return null;
  return corners;
}
// A chromatic outline can follow a graphic within the TV rather than the
// display perimeter. Require agreement between masks and visible side evidence.
export function corroborateScreen(image, color, blue) {
  if (!color || !blue) return null;
  const { width, height, data, channels = 4 } = image;
  const sides = color.map((p, i) => length(p, color[(i + 1) % 4]));
  const narrow = Math.min(...sides),
    wide = Math.max(...sides);
  if (
    narrow < 24 ||
    wide > narrow * 3 ||
    color.some(
      (p, i) =>
        length(p, blue[i]) > narrow * 0.12 ||
        cross(p, color[(i + 1) % 4], color[(i + 2) % 4]) <= 0,
    )
  )
    return null;
  function chroma(x, y) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || x >= width || y < 0 || y >= height) return 0;
    const i = (y * width + x) * channels;
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2];
    return Math.max(r, g, b) - Math.min(r, g, b);
  }
  const reach = Math.max(3, narrow * 0.065);
  const supported = color.filter(([x, y], i) => {
    const [endX, endY] = color[(i + 1) % 4];
    const dx = endX - x,
      dy = endY - y;
    const nx = -dy / sides[i],
      ny = dx / sides[i];
    // A real side has sustained contrast at one offset, not scattered hits.
    for (const offset of [-reach, -reach / 2, 0, reach / 2, reach]) {
      let hits = 0;
      for (let sample = 1; sample <= 18; sample++) {
        const t = 0.15 + (0.7 * sample) / 19;
        const px = x + dx * t + nx * offset,
          py = y + dy * t + ny * offset;
        if (
          chroma(px + (nx * reach) / 2, py + (ny * reach) / 2) -
            chroma(px - (nx * reach) / 2, py - (ny * reach) / 2) >=
          18
        )
          hits++;
      }
      if (hits >= 9) return true;
    }
    return false;
  });
  return supported.length >= 3 ? color : null;
}

export function recoverScreen(image, color, blue) {
  if (color) return corroborateScreen(image, color, blue);
  return corroborateScreen(
    image,
    detectScreen(image, "color", true),
    detectScreen(image, "blue", true),
  );
}

function solve(a, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++)
      if (Math.abs(a[k][i]) > Math.abs(a[p][i])) p = k;
    [a[i], a[p]] = [a[p], a[i]];
    [b[i], b[p]] = [b[p], b[i]];
    const v = a[i][i];
    if (Math.abs(v) < 1e-9) throw Error("画面の位置を特定できませんでした。");
    for (let j = i; j < n; j++) a[i][j] /= v;
    b[i] /= v;
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const f = a[k][i];
      for (let j = i; j < n; j++) a[k][j] -= f * a[i][j];
      b[k] -= f * b[i];
    }
  }
  return b;
}
export function rectify(image, corners, width = 1600, height = 900) {
  const a = [],
    b = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ][i],
      [x, y] = corners[i];
    a.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    a.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }
  const m = solve(a, b),
    out = new Uint8ClampedArray(width * height * 4),
    c = image.channels || 4;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1),
        v = y / (height - 1),
        d = m[6] * u + m[7] * v + 1;
      const sx = Math.max(
          0,
          Math.min(image.width - 1, (m[0] * u + m[1] * v + m[2]) / d),
        ),
        sy = Math.max(
          0,
          Math.min(image.height - 1, (m[3] * u + m[4] * v + m[5]) / d),
        );
      const x0 = Math.floor(sx),
        y0 = Math.floor(sy),
        fx = sx - x0,
        fy = sy - y0,
        idx = (y * width + x) * 4;
      for (let k = 0; k < 3; k++) {
        const at = (xx, yy) =>
          image.data[
            (Math.min(image.height - 1, yy) * image.width +
              Math.min(image.width - 1, xx)) *
              c +
              k
          ];
        out[idx + k] =
          at(x0, y0) * (1 - fx) * (1 - fy) +
          at(x0 + 1, y0) * fx * (1 - fy) +
          at(x0, y0 + 1) * (1 - fx) * fy +
          at(x0 + 1, y0 + 1) * fx * fy;
      }
      out[idx + 3] = 255;
    }
  return { data: out, width, height, channels: 4 };
}
export function cropRegion(
  image,
  [left, top, w, h],
  threshold = 60,
  pad = 20,
  channel = 0,
) {
  const cw = Math.round(w * image.width),
    ch = Math.round(h * image.height),
    width = cw + pad * 2,
    height = ch + pad * 2,
    out = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) {
      const i =
          ((y + Math.round(top * image.height)) * image.width +
            x +
            Math.round(left * image.width)) *
          4,
        j = ((y + pad) * width + x + pad) * 4;
      const value = image.data[i + channel] > threshold ? 0 : 255;
      out[j] = out[j + 1] = out[j + 2] = value;
    }
  return { data: out, width, height, channels: 4 };
}
export function components(image) {
  const { width: w, height: h, data } = image,
    seen = new Uint8Array(w * h),
    queue = new Int32Array(w * h),
    list = [];
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || data[i * 4] > 128) continue;
    let f = 0,
      l = 1,
      x0 = i % w,
      x1 = x0,
      y0 = Math.floor(i / w),
      y1 = y0;
    queue[0] = i;
    seen[i] = 1;
    while (f < l) {
      const k = queue[f++],
        x = k % w,
        y = Math.floor(k / w);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (const n of [
        x > 0 ? k - 1 : -1,
        x < w - 1 ? k + 1 : -1,
        y > 0 ? k - w : -1,
        y < h - 1 ? k + w : -1,
      ])
        if (n >= 0 && !seen[n] && data[n * 4] < 128) {
          seen[n] = 1;
          queue[l++] = n;
        }
    }
    if (l > 12)
      list.push({ x0, y0, x1, y1, area: l, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  }
  return list;
}
export function normalizeScore(image) {
  const cs = components(image),
    tall = cs
      .filter((c) => c.h > image.height * 0.4 && c.w > 20)
      .sort((a, b) => b.area - a.area)
      .slice(0, 2);
  if (tall.length !== 2) return null;
  const baseline = (tall[0].y1 + tall[1].y1) / 2,
    maxHeight = Math.max(...tall.map((c) => c.h));
  const digits = cs
    .filter(
      (c) =>
        Math.abs(c.y1 - baseline) < maxHeight * 0.12 &&
        c.h > maxHeight * 0.4 &&
        c.w > 15,
    )
    .sort((a, b) => a.x0 - b.x0);
  if (digits.length < 5 || digits.length > 6) return null;
  const split = digits.length - 3,
    left = digits[split - 1],
    right = digits[split];
  // Some score fonts draw a square decimal about one quarter of the large glyph height.
  // Require exactly one small component in the observed gap at the baseline.
  const dots = cs.filter(
    (c) =>
      c.x0 > left.x1 &&
      c.x1 < right.x0 &&
      c.h < maxHeight * 0.32 &&
      c.w < maxHeight * 0.32 &&
      Math.abs(c.y1 - baseline) < maxHeight * 0.15,
  );
  if (dots.length !== 1) return null;
  const height = 190,
    spacing = 12,
    pad = 16,
    dotWidth = 16,
    sizes = digits.map((c) => Math.round((c.w / c.h) * 150)),
    width =
      sizes.reduce((a, b) => a + b, 0) +
      spacing * (digits.length + 1) +
      pad * 2 +
      dotWidth,
    out = new Uint8ClampedArray(width * height * 4).fill(255);
  let offset = pad;
  digits.forEach((c, i) => {
    if (i === split) {
      for (let y = 150; y < 164; y++)
        for (let x = 0; x < dotWidth; x++) {
          const j = (y * width + offset + x) * 4;
          out[j] = out[j + 1] = out[j + 2] = 0;
        }
      offset += dotWidth + spacing;
    }
    const dw = sizes[i];
    for (let y = 0; y < 150; y++)
      for (let x = 0; x < dw; x++) {
        const sx = c.x0 + Math.min(c.w - 1, Math.floor((x / dw) * c.w)),
          sy = c.y0 + Math.min(c.h - 1, Math.floor((y / 150) * c.h)),
          j = ((y + pad) * width + offset + x) * 4,
          v = image.data[(sy * image.width + sx) * 4];
        out[j] = out[j + 1] = out[j + 2] = v;
      }
    offset += dw + spacing;
  });
  return { data: out, width, height, channels: 4, decimalIndex: split };
}

export function colorRegion(image, [left, top, w, h], pad = 20) {
  const cw = Math.round(w * image.width),
    ch = Math.round(h * image.height),
    width = cw + pad * 2,
    height = ch + pad * 2,
    out = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) {
      const sx = Math.max(
          0,
          Math.min(image.width - 1, x + Math.round(left * image.width)),
        ),
        sy = Math.max(
          0,
          Math.min(image.height - 1, y + Math.round(top * image.height)),
        ),
        i = (sy * image.width + sx) * 4,
        j = ((y + pad) * width + x + pad) * 4;
      out[j] = image.data[i];
      out[j + 1] = image.data[i + 1];
      out[j + 2] = image.data[i + 2];
    }
  return { data: out, width, height, channels: 4 };
}

// Locate on a small preview, then crop from the decoder's native pixels before resizing.
export function screenCrop(image) {
  const portrait = image.height > image.width;
  // An upright TV stays horizontal in a portrait photo. The space above and
  // below it should not determine the minimum acceptable screen height.
  const options = { portraitCrop: portrait };
  let quad = detectScreen(image, "color", false, options);
  if (portrait && !quad?.fitted) {
    // Glare and scan lines can split a screen's color. Use the smoothed
    // frame only when both masks and the visible edges agree.
    quad = corroborateScreen(
      image,
      detectScreen(image, "color", true, options),
      detectScreen(image, "blue", true, options),
    );
  }
  if (!quad?.fitted) return null;
  const xs = quad.map((p) => p[0]),
    ys = quad.map((p) => p[1]);
  const w = Math.max(...xs) - Math.min(...xs),
    h = Math.max(...ys) - Math.min(...ys);
  const padX = w * 0.06,
    padY = h * 0.06;
  const left = Math.max(0, (Math.min(...xs) - padX) / image.width),
    top = Math.max(0, (Math.min(...ys) - padY) / image.height);
  const right = Math.min(1, (Math.max(...xs) + padX) / image.width),
    bottom = Math.min(1, (Math.max(...ys) + padY) / image.height);
  if (
    (portrait ? bottom - top : Math.max(right - left, bottom - top)) > 0.88 ||
    right - left < 0.12 ||
    (!portrait && bottom - top < 0.08)
  )
    return null;
  return { left, top, width: right - left, height: bottom - top };
}
