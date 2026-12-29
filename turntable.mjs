import { part } from "./model.mjs";

// Preserve offsets from the fixed turntable axis for multi-view captures.
function profile({ width, height, data }, threshold, light, smooth) {
  if (
    ![width, height].every((n) => Number.isInteger(n) && n >= 2 && n <= 216) ||
    !(data instanceof Uint8ClampedArray) ||
    data.length !== width * height * 4
  )
    throw Error("Invalid turntable frame.");
  let rows = [];
  for (let y = 0; y < height; y++) {
    let left = width,
      right = 0;
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x),
        value = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      if (
        data[i + 3] >= 128 &&
        (light ? value >= threshold : value < threshold)
      ) {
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
  rows = rows.slice(rows.findIndex(Boolean)).reverse();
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
  return rows.map((row) => row.map((x) => x / rows.length));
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
  { size, threshold = 128, light = false, smooth = 0 },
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
  const views = frames.map((f, i) => {
    const angle =
      frames.length === 2
        ? (i * Math.PI) / 2
        : (i * 2 * Math.PI) / frames.length;
    let rows;
    try {
      rows = profile(f, threshold, light, smooth);
    } catch (e) {
      throw Error("View " + (i + 1) + " · " + e.message);
    }
    return {
      rows,
      a: Math.cos(angle),
      b: Math.sin(angle),
    };
  });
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
