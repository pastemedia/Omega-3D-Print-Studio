import { part } from "./model.mjs";

// Source rows run downward. The top surface faces +Z and reads upright from above.
export function pictureSolid(
  { width, height, data },
  { size, base, rise, mode, threshold = 128, smooth = 0 },
) {
  if (
    ![width, height].every((n) => Number.isInteger(n) && n >= 2 && n <= 216) ||
    !(data instanceof Uint8ClampedArray) ||
    data.length !== 4 * width * height
  )
    throw Error("Invalid picture grid.");
  if (
    ![size, base, rise, threshold].every(Number.isFinite) ||
    ![0, 1, 2, 3].includes(smooth) ||
    size < 5 ||
    size > 1000 ||
    base < 1 ||
    base > 25 ||
    rise < 0.1 ||
    rise > 50 ||
    threshold < 0 ||
    threshold > 255 ||
    !["relief", "lithophane", "logo"].includes(mode)
  )
    throw Error("Check size, base, height and threshold.");
  const w = (size * width) / Math.max(width, height),
    d = (size * height) / Math.max(width, height);
  if (Math.min(w, d) < 1)
    throw Error("Increase the size or crop this narrow image.");
  const vertices = [],
    faces = [];
  let field = new Float64Array(width * height);
  for (let i = 0; i < data.length; i += 4) {
    const light =
      (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    const level =
      mode === "logo"
        ? Number(light * 255 < threshold)
        : mode === "lithophane"
          ? 1 - light
          : light;
    field[i / 4] = (level * data[i + 3]) / 255;
  }
  // Separable binomial blur, clamping borders and pinning transparent pixels.
  const tmp = new Float64Array(field.length);
  for (let pass = 0; pass < smooth; pass++) {
    for (let i = 0; i < field.length; i++) {
      const x = i % width;
      tmp[i] =
        (field[x ? i - 1 : i] +
          2 * field[i] +
          field[x === width - 1 ? i : i + 1]) /
        4;
    }
    for (let i = 0; i < field.length; i++) {
      field[i] = data[4 * i + 3]
        ? (tmp[i < width ? i : i - width] +
            2 * tmp[i] +
            tmp[i + width >= field.length ? i : i + width]) /
          4
        : 0;
    }
  }
  let h = 0,
    min = Infinity;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const a = y * width + x;
      const z = base + rise * field[a];
      h = Math.max(h, z);
      min = Math.min(min, z);
      vertices.push((w * x) / (width - 1), d * (1 - y / (height - 1)), z);
      if (x < width - 1 && y < height - 1) {
        const c = a + width;
        faces.push(a, c, a + 1, a + 1, c, c + 1);
      }
    }
  if (h - min < 0.0001)
    throw Error(
      "No height contrast. Adjust the threshold or choose a different image.",
    );
  // Share the top perimeter with the side walls. A single fan seals the flat base.
  const rim = [];
  for (let y = 0; y < height - 1; y++) rim.push(y * width);
  for (let x = 0; x < width - 1; x++) rim.push((height - 1) * width + x);
  for (let y = height - 1; y > 0; y--) rim.push(y * width + width - 1);
  for (let x = width - 1; x > 0; x--) rim.push(x);
  const center = vertices.length / 3;
  vertices.push(w / 2, d / 2, 0);
  for (const a of rim) vertices.push(vertices[3 * a], vertices[3 * a + 1], 0);
  rim.forEach((a, i) => {
    const j = (i + 1) % rim.length,
      b = rim[j],
      u = center + 1 + i,
      v = center + 1 + j;
    faces.push(a, u, b, b, u, v, center, v, u);
  });
  return { ...part("Solid"), w, d, h, vertices, faces, color: "#e3ddcf" };
}
