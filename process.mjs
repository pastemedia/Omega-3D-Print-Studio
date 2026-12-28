// Lowest vertical intersection at each grid point gives bed-accessible undersides.
export function pillars(job) {
  const hits = new Map(),
    pitch = 4;
  for (const { a } of job.triangles)
    for (let i = 0; i < a.length; i += 9) {
      const x = a[i],
        y = a[i + 1],
        z = a[i + 2];
      const ux = a[i + 3] - x,
        uy = a[i + 4] - y,
        uz = a[i + 5] - z;
      const vx = a[i + 6] - x,
        vy = a[i + 7] - y,
        vz = a[i + 8] - z;
      const nz = ux * vy - uy * vx;
      if (nz >= -1e-9) continue;
      const steep = -nz >= Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz);
      const start = (t) => Math.ceil(t / pitch) * pitch;
      for (
        let X = start(Math.min(x, x + ux, x + vx));
        X <= Math.max(x, x + ux, x + vx);
        X += pitch
      )
        for (
          let Y = start(Math.min(y, y + uy, y + vy));
          Y <= Math.max(y, y + uy, y + vy);
          Y += pitch
        ) {
          const u = ((X - x) * vy - (Y - y) * vx) / nz,
            v = (ux * (Y - y) - uy * (X - x)) / nz;
          if (u < -1e-7 || v < -1e-7 || u + v > 1.0000001) continue;
          const h = z + u * uz + v * vz,
            key = X + "," + Y;
          if (!hits.has(key) || hits.get(key).h > h)
            hits.set(key, { X, Y, h, steep });
        }
    }
  return [...hits.values()].filter(
    ({ X, Y, h, steep }) =>
      steep &&
      h > 2 * job.step &&
      Math.abs(X) + 1 < job.bed[0] / 2 &&
      Math.abs(Y) + 1 < job.bed[1] / 2,
  );
}
export function supportLayer(job, i, posts) {
  const paths = [];
  for (const { X, Y, h } of posts) {
    const remaining = h - (i + 0.5) * job.step;
    if (remaining < (job.resin ? 0 : job.step)) continue;
    const r = job.resin ? Math.min(0.65, 0.18 + remaining * 0.5) : 0.6;
    const path = [];
    for (let j = 0; j < 12; j++) {
      const angle = (j * Math.PI) / 6;
      path.push([X + r * Math.cos(angle), Y + r * Math.sin(angle)]);
    }
    path.push(path[0]);
    paths.push(path);
  }
  return paths;
}
export function exposure(settings, count) {
  const { normal, bottom, base } = settings;
  if (
    !Number.isFinite(normal) ||
    normal < 0.1 ||
    normal > 60 ||
    !Number.isFinite(bottom) ||
    bottom < normal ||
    bottom > 180 ||
    !Number.isInteger(base) ||
    base < 0 ||
    base > 100
  )
    throw Error(
      "Check resin exposure. Bottom must be at least normal. Use 0–100 base layers.",
    );
  return {
    normal,
    bottom,
    base: Math.min(base, count),
    totalSeconds:
      Math.min(base, count) * bottom + Math.max(0, count - base) * normal,
  };
}
const startup = {
  "Prusa MK4S":
    'M862.3 P "MK4S"\nM862.1 P0.4\nM140 S60\nM104 S170\nM190 S60\nM109 S170\nG28\nG29 P1\nG29 P3.2\nG29 P3.13\nG29 A\nM109 S210',
  "Ender-3 V3 SE":
    "M220 S100\nM221 S100\nM140 S60\nM104 S150\nM190 S60\nG28\nM420 S1\nM109 S205",
  "Kobra S1": "G9111 bedTemp=60 extruderTemp=210",
};
export function header(name) {
  if (!Object.hasOwn(startup, name))
    throw Error("No validated G-code mapping for this selection");
  return (
    "; Omega simulation only | " +
    name +
    " | PLA 0.4 mm / 1.75 mm\nG90\n" +
    startup[name] +
    "\nG90\nM83\nG92 E0\n"
  );
}
export function footer(job) {
  return (
    "M400\nG90\nG0 Z" +
    Math.min(job.bed[2], job.count * job.step + 2).toFixed(3) +
    " F420\nM400\nM104 S0\nM140 S0\nM107\nM84\n"
  );
}
export function swaps(name, text, count) {
  if (!text?.trim()) return [];
  const layers = text.split(",").map((n) => Number(n.trim()));
  if (
    name !== "Prusa MK4S" ||
    layers.length > 50 ||
    layers.some(
      (n, i) =>
        !Number.isInteger(n) || n < 2 || n > count || n <= layers[i - 1],
    )
  )
    throw Error(
      "Enter increasing MK4S layer numbers between 2 and " + count + ".",
    );
  return layers;
}
