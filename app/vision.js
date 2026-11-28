// Pixel-only processing shared by Canvas in the PWA and the local test runner.
export function detectScreen(
  { data, width, height, channels = 4 },
  mode = "color",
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
      const r = data[i],
        g = data[i + 1],
        b = data[i + 2];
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
  if (best.length < w * h * 0.08) return null;
  const points = best.map((k) => [(k % w) * step, Math.floor(k / w) * step]);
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
