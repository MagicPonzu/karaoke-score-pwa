import { cropRegion, components } from "./vision.js";
export function textRegion(image, region, cutoff = 45, channel = 0) {
  const binary = cropRegion(image, region, cutoff, 0, channel);
  const erased = [];
  for (let y = 0; y < binary.height; y++) {
    let run = 0,
      longest = 0;
    for (let x = 0; x < binary.width; x++) {
      run = binary.data[(y * binary.width + x) * 4] < 128 ? run + 1 : 0;
      longest = Math.max(longest, run);
    }
    if (longest > binary.width * 0.32) erased.push(y);
  }
  for (const y of erased)
    for (let x = 0; x < binary.width; x++) {
      const i = (y * binary.width + x) * 4;
      binary.data[i] = binary.data[i + 1] = binary.data[i + 2] = 255;
    }
  const cs = components(binary),
    limit = Math.min(85, binary.height * 0.8);
  const letters = cs.filter(
    (c) =>
      c.h >= 12 && c.h <= limit && c.area >= 25 && c.w < binary.width * 0.45,
  );
  if (!letters.length) return null;
  // Find one coherent line of glyphs; long glowing rules and large profile pictures are not glyphs.
  let best = null;
  for (const c of letters) {
    const cy = (c.y0 + c.y1) / 2,
      group = letters.filter(
        (q) => Math.abs((q.y0 + q.y1) / 2 - cy) < Math.max(c.h, q.h) * 0.4,
      );
    const area = group.reduce((n, q) => n + q.area, 0),
      centrality = 1 - Math.abs(cy - binary.height / 2) / binary.height;
    const rank = area * centrality;
    if (!best || rank > best.rank) best = { rank, group };
  }
  const group = best.group;
  let x0 = Math.min(...group.map((c) => c.x0)),
    x1 = Math.max(...group.map((c) => c.x1)),
    y0 = Math.min(...group.map((c) => c.y0)),
    y1 = Math.max(...group.map((c) => c.y1));
  // Include punctuation and kana strokes within the line, preserving the recognized wording.
  for (const c of cs) {
    if (
      c.y0 >= y0 - 3 &&
      c.y1 <= y1 + 4 &&
      c.x0 >= x0 - 50 &&
      c.x1 <= x1 + 50 &&
      c.w < Math.max(50, (y1 - y0) * 2)
    ) {
      x0 = Math.min(x0, c.x0);
      x1 = Math.max(x1, c.x1);
      y0 = Math.min(y0, c.y0);
      y1 = Math.max(y1, c.y1);
    }
  }
  const pad = 20,
    width = x1 - x0 + 1 + pad * 2,
    height = y1 - y0 + 1 + pad * 2,
    out = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const i = (y * binary.width + x) * 4,
        j = ((y - y0 + pad) * width + x - x0 + pad) * 4;
      out[j] = out[j + 1] = out[j + 2] = binary.data[i];
    }
  return {
    data: out,
    width,
    height,
    channels: 4,
    bounds: [
      region[0] + x0 / image.width,
      region[1] + y0 / image.height,
      (x1 - x0 + 1) / image.width,
      (y1 - y0 + 1) / image.height,
    ],
  };
}

// Remove the uneven background at the scale of the character strokes.
export function localTextContrast(image, channel) {
  const { width, height, data } = image,
    stride = width + 1;
  const sums = new Int32Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += data[(y * width + x) * 4 + channel];
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + row;
    }
  }
  const radius = Math.max(3, Math.round(height / 7));
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - radius),
      bottom = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - radius),
        right = Math.min(width, x + radius + 1);
      const total =
        sums[bottom * stride + right] -
        sums[top * stride + right] -
        sums[bottom * stride + left] +
        sums[top * stride + left];
      const offset = (y * width + x) * 4;
      const background = total / ((right - left) * (bottom - top));
      const value = 128 + 3 * (data[offset + channel] - background);
      out[offset] = out[offset + 1] = out[offset + 2] = value;
      out[offset + 3] = 255;
    }
  }
  return { width, height, data: out, channels: 4 };
}
