import { part } from "./model.mjs";

// Preserve offsets from the fixed turntable axis for multi-view captures.
function profile({ width, height, data }, threshold, light, smooth) {
  if (
    ![width, height].every((n) => Number.isInteger(n) && n >= 2 && n <= 216) ||
    !(data instanceof Uint8ClampedArray) ||
    data.length !== width * height * 4
  )
    throw Error("Invalid turntable frame.");
  const mask = new Float32Array(width * height);
  let rows = [];
  for (let y = 0; y < height; y++) {
    let left = width,
      right = 0;
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x),
        value = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      // Keep subpixel coverage at transparent contours for the volume field.
      if (light ? value >= threshold : value < threshold)
        mask[y * width + x] = data[i + 3] / 255;
      if (mask[y * width + x] >= 0.5) {
        left = Math.min(left, x);
        right = x + 1;
      }
    }
    if (right && (left === 0 || right === width || !y || y === height - 1))
      throw Error(
        "Leave a background margin around the subject or switch foreground.",
      );
    rows.push(right ? [left - width / 2, right - width / 2] : null);
  }
  while (rows.length && !rows.at(-1)) rows.pop();
  const top = rows.findIndex(Boolean);
  rows = rows.slice(top).reverse();
  if (rows.length < 2 || rows.includes(null))
    throw Error(
      "Use a continuous silhouette at least two rows tall. Check the cutoff.",
    );
  for (let pass = 0; pass < smooth; pass++)
    rows = rows.map((row, i) =>
      row.map(
        (v, j) =>
          ((rows[i - 1] ?? row)[j] + 2 * v + (rows[i + 1] ?? row)[j]) / 4,
      ),
    );
  return {
    width,
    height,
    mask,
    top,
    rows: rows.map((row) => row.map((x) => x / rows.length)),
  };
}

// Clip a horizontal section against each projected silhouette boundary.
function clip(poly, [a, b, c]) {
  const out = [],
    distance = ([x, y]) => c - a * x - b * y;
  let p = poly.at(-1);
  for (const q of poly) {
    const u = distance(p),
      v = distance(q);
    if (u < 0 !== v < 0)
      out.push(p.map((x, i) => x + ((q[i] - x) * u) / (u - v)));
    if (v >= 0) out.push(q);
    p = q;
  }
  return out;
}

export function turntableSolid(
  frames,
  {
    size,
    threshold = 128,
    light = false,
    smooth = 0,
    carve = false,
    axis = 0.5,
    kernel,
  },
) {
  if (
    !Array.isArray(frames) ||
    !frames.length ||
    frames.length > 24 ||
    !Number.isFinite(size) ||
    size < 5 ||
    size > 1000 ||
    !Number.isInteger(threshold) ||
    threshold < 1 ||
    threshold > 254 ||
    ![0, 1, 2, 3].includes(smooth)
  )
    throw Error("Choose 1–24 pictures and a size from 5 to 1000 mm.");
  if (!Number.isFinite(axis) || axis <= 0 || axis >= 1)
    throw Error("Set the axis inside the picture.");
  const views = frames.map((f, i) => {
    const angle =
      frames.length === 2
        ? (i * Math.PI) / 2
        : (i * 2 * Math.PI) / frames.length;
    let view;
    try {
      view = profile(f, threshold, light, smooth);
    } catch (e) {
      throw Error("View " + (i + 1) + " · " + e.message);
    }
    const shift = ((axis - 0.5) * view.width) / view.rows.length;
    if (shift) view.rows = view.rows.map((row) => row.map((x) => x - shift));
    return {
      axis,
      ...view,
      a: Math.cos(angle),
      b: Math.sin(angle),
    };
  });
  if (carve) return carveViews(views, size, smooth, kernel);
  const count = Math.max(...views.map((v) => v.rows.length)),
    n = 144,
    vertices = [],
    faces = [],
    caps = [];
  for (let k = 0; k < count; k++) {
    const z = k / (count - 1);
    const planes = views.flatMap(({ rows, a, b }) => {
      const [lo, hi] = rows[Math.round(z * (rows.length - 1))];
      return [
        [a, b, hi],
        [-a, -b, -lo],
      ];
    });
    const circular = views.length === 1;
    const poly = circular
      ? [[0, 0]]
      : planes.reduce(clip, [
          [-256, -256],
          [256, -256],
          [256, 256],
          [-256, 256],
        ]);
    const center = [0, 1].map(
      (i) => poly.reduce((sum, p) => sum + p[i], 0) / poly.length,
    );
    const bounds = planes.map(([a, b, c]) => [
      a,
      b,
      c - a * center[0] - b * center[1],
    ]);
    if (!circular && (!poly.length || bounds.some((p) => p[2] < 1e-8)))
      throw Error("Views disagree. Check frame order, centering and cutoff.");
    if (!k || k === count - 1) caps.push(...center, z);
    // Equal angular samples keep adjacent rings connected as polygon corners change.
    for (let j = 0; j < n; j++) {
      const t = (2 * Math.PI * j) / n,
        x = Math.cos(t),
        y = Math.sin(t);
      let r = circular ? (planes[0][2] + planes[1][2]) / 2 : Infinity;
      if (!circular)
        for (const [a, b, c] of bounds) {
          const dot = a * x + b * y;
          if (dot > 0) r = Math.min(r, c / dot);
        }
      vertices.push(center[0] + r * x, center[1] + r * y, z);
      const u = k * n + j,
        v = k * n + ((j + 1) % n);
      if (k < count - 1) faces.push(u, v, u + n, v, v + n, u + n);
      if (!k) faces.push(count * n, v, u);
      if (k === count - 1) faces.push(count * n + 1, u, v);
    }
  }
  vertices.push(...caps);
  return sizedSolid(vertices, faces, size);
}
function sizedSolid(vertices, faces, size) {
  const dims = [0, 1, 2].map((i) => {
    const axis = vertices.filter((_, j) => j % 3 === i);
    return Math.max(...axis) - Math.min(...axis);
  });
  const longest = Math.max(...dims),
    scale = (x) => (x / longest) * size;
  const [w, d, h] = dims.map(scale);
  if (Math.min(w, d, h) < 1) throw Error("All dimensions must reach 1 mm.");
  return {
    ...part("Solid"),
    w,
    d,
    h,
    vertices: vertices.map(scale),
    faces,
    color: "#60cfb7",
  };
}

// Intersect the back-projected masks. A point must be inside every silhouette.
// World units here are fractions of the photographed subject's height.
function carveViews(views, size, smooth, kernel) {
  if (views.length < 2)
    throw Error(
      "Choose front and right pictures or an evenly spaced sequence.",
    );
  if (!kernel) throw Error("Geometry engine loading. Try again shortly.");
  let radius = 0;
  for (const v of views) {
    for (const [l, r] of v.rows) radius = Math.max(radius, -l, r);
    const w = v.width;
    for (let pass = 0; pass < smooth; pass++) {
      const next = new Float32Array(v.mask.length);
      for (let y = 1; y < v.height - 1; y++)
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x,
            m = v.mask;
          next[i] = (4 * m[i] + m[i - 1] + m[i + 1] + m[i - w] + m[i + w]) / 8;
        }
      v.mask = next;
    }
  }
  // The sparsest angular coverage is three views, with a 60° half-gap.
  const bound =
    radius * (views.length === 2 ? 1 : 1 / Math.cos(Math.PI / views.length));
  const samples = Math.max(...views.map((v) => Math.max(v.width, v.height)));
  const step =
    Math.max(1, 2 * bound) / (samples <= 80 ? 36 : samples <= 144 ? 56 : 80);
  if (step > 0.1) throw Error("Centre the subject and crop excess background.");
  const extent = bound + 2 * step;
  function field([x, y, z]) {
    let value = 0.5;
    for (const { width: w, height, mask, top, rows, axis, a, b } of views) {
      const u = (x * a + y * b) * rows.length + w * axis - 0.5,
        v = top + (1 - z) * rows.length - 0.5;
      if (u < 0 || v < 0 || u >= w - 1 || v >= height - 1) return -step;
      const col = Math.floor(u),
        row = Math.floor(v),
        i = row * w + col,
        dx = u - col,
        dy = v - row;
      const alpha =
        (1 - dy) * (mask[i] * (1 - dx) + mask[i + 1] * dx) +
        dy * (mask[i + w] * (1 - dx) + mask[i + w + 1] * dx);
      if (alpha === 0) return -step;
      value = Math.min(value, alpha - 0.5);
    }
    return value * 2 * step;
  }
  const raw = kernel.Manifold.levelSet(
    field,
    { min: [-extent, -extent, -2 * step], max: [extent, extent, 1 + 2 * step] },
    step,
    0,
    step * 0.01,
  );
  let solid;
  try {
    solid = raw.simplify(step * 0.08);
    if (!(solid.volume() > 0))
      throw Error("No shared volume. Check view order and centering.");
    const pieces = solid.decompose();
    try {
      if (pieces.length !== 1)
        throw Error(
          "Separate fragments detected. Clean up the background or adjust smoothing.",
        );
    } finally {
      for (const piece of pieces) piece.delete();
    }
    const { vertProperties, triVerts } = solid.getMesh();
    if (vertProperties.length > 150000 || triVerts.length > 300000)
      throw Error("Model too detailed. Lower detail or increase smoothing.");
    return sizedSolid(Array.from(vertProperties), Array.from(triVerts), size);
  } finally {
    solid?.delete();
    raw.delete();
  }
}

// Opposite projections reverse the object's horizontal offsets. Adding
// corresponding edges cancels those offsets, even for asymmetric objects.
export function estimateAxis(frames, { threshold = 128, light = false } = {}) {
  if (frames.length < 4 || frames.length > 24 || frames.length % 2)
    throw Error(
      "Auto axis needs an even set of 4–24 views. Choose centred or manual for this set.",
    );
  const views = frames.map((f, i) => {
    try {
      return profile(f, threshold, light, 0);
    } catch (e) {
      throw Error("View " + (i + 1) + " · " + e.message);
    }
  });
  const pairs = [];
  for (let i = 0; i < views.length / 2; i++) {
    const a = views[i],
      b = views[i + views.length / 2];
    const scale = a.width / a.rows.length + b.width / b.rows.length;
    const offsets = [];
    for (let k = 0; k < 51; k++) {
      const left = a.rows[Math.round((k * (a.rows.length - 1)) / 50)];
      const right = b.rows[Math.round((k * (b.rows.length - 1)) / 50)];
      for (let j = 0; j < 2; j++)
        offsets.push((left[j] + right[1 - j]) / scale);
    }
    pairs.push(offsets);
  }
  const all = pairs.flat().sort((a, b) => a - b);
  const mid = all.length / 2;
  const shift = (all[mid - 1] + all[mid]) / 2;
  for (const [i, pair] of pairs.entries()) {
    const tolerance = Math.max(
      0.015,
      2 / Math.min(views[i].width, views[i + pairs.length].width),
    );
    if (
      pair.filter((v) => Math.abs(v - shift) > tolerance).length >
      pair.length * 0.2
    )
      throw Error(
        "Views " +
          (i + 1) +
          " and " +
          (i + 1 + pairs.length) +
          " disagree. Check opposite angles and framing or use manual alignment.",
      );
  }
  return 0.5 + shift;
}
