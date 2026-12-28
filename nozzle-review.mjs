// Segment parameters are fractions of motion and prior deposition respectively.
// Parallel overlapping segments need both ends tested since Z can slope.
const eps = 1e-8,
  threshold = 0.01;
function crossing(t, x, y, u, v, z, end) {
  const dx = u - x,
    dy = v - y,
    rx = t.x - x,
    ry = t.y - y;
  const det = dx * t.dy - dy * t.dx;
  function point(f) {
    if (f < -eps || f > 1 + eps) return;
    const a = t.x + f * t.dx,
      b = t.y + f * t.dy;
    const g = ((a - x) * dx + (b - y) * dy) / (dx * dx + dy * dy);
    if (g < -eps || g > 1 + eps) return;
    const tip = t.z + f * (t.end - t.z),
      printed = z + g * (end - z);
    if (printed - tip > threshold + eps) return { x: a, y: b, tip, printed };
  }
  if (!dx && !dy) return;
  if (Math.abs(det) > 1e-12) return point((rx * dy - ry * dx) / det);
  if (Math.abs(rx * dy - ry * dx) > eps * Math.hypot(dx, dy)) return;
  if (!t.dx && !t.dy) return point(t.end < t.z ? 1 : 0);
  const f = Math.abs(t.dx) > Math.abs(t.dy) ? -rx / t.dx : -ry / t.dy;
  const g = f + (Math.abs(t.dx) > Math.abs(t.dy) ? dx / t.dx : dy / t.dy);
  return (
    point(Math.max(0, Math.min(f, g))) || point(Math.min(1, Math.max(f, g)))
  );
}
// Segment fractions f (motion) and g (extrusion) lie in the unit square.
// Clip that square by the vertical clearance requirement. Unless the XY
// centrelines intersect, the closest pair lies on a clipped boundary edge.
function footprint(t, x, y, u, v, z, end, width, estimated, head) {
  const limit = threshold + (head?.height ?? 0);
  const radius = width / 2 + (head?.radius ?? t.diameter / 2);
  if (!(radius > 0) || Math.max(z, end) - Math.min(t.z, t.end) <= limit + eps)
    return;
  const dx = u - x,
    dy = v - y,
    dt = t.end - t.z,
    dz = end - z;
  const clearance = (f, g) => z + g * dz - t.z - f * dt - limit - 2 * eps;
  let best = Math.max(0, radius - eps) ** 2,
    hit;
  function edge(f, g, F, G) {
    const ax = t.x + f * t.dx - x - g * dx,
      ay = t.y + f * t.dy - y - g * dy;
    const bx = (F - f) * t.dx - (G - g) * dx,
      by = (F - f) * t.dy - (G - g) * dy;
    const norm = bx * bx + by * by;
    const r = norm ? Math.max(0, Math.min(1, -(ax * bx + ay * by) / norm)) : 0;
    const distance = (ax + r * bx) ** 2 + (ay + r * by) ** 2;
    if (distance >= best) return;
    best = distance;
    f += r * (F - f);
    g += r * (G - g);
    hit = {
      x: t.x + f * t.dx,
      y: t.y + f * t.dy,
      tip: t.z + f * dt,
      printed: z + g * dz,
      separation: Math.sqrt(distance),
      width,
      diameter: t.diameter,
      estimated,
      ...(head ? { head } : {}),
    };
  }
  let cut;
  function clip(f, g, F, G) {
    const a = clearance(f, g),
      b = clearance(F, G);
    if (a < 0 && b < 0) return;
    if (a >= 0 && b >= 0) return edge(f, g, F, G);
    const r = a / (a - b),
      i = f + r * (F - f),
      j = g + r * (G - g);
    if (a >= 0) edge(f, g, i, j);
    else edge(i, j, F, G);
    if (cut) edge(cut[0], cut[1], i, j);
    else cut = [i, j];
  }
  clip(0, 0, 1, 0);
  clip(1, 0, 1, 1);
  clip(1, 1, 0, 1);
  clip(0, 1, 0, 0);
  return hit;
}

function chords(x, y, u, v, z, end, arc, visit) {
  if (!arc) return visit(x, y, u, v, z, end);
  let i = 0;
  arc.trace((a, b, c, d) => {
    const start = z + ((end - z) * i) / arc.count;
    visit(a, b, c, d, start, z + ((end - z) * ++i) / arc.count);
  });
}

// Index only moves below the highest printed Z. Ordinary monotonic jobs
// require no second replay and store no deposition geometry.
export function headEnvelope(input) {
  if (input === undefined) return;
  const { radius, height } = input ?? {};
  if (
    !Number.isFinite(radius) ||
    radius < 0.1 ||
    radius > 200 ||
    !Number.isFinite(height) ||
    height < 0 ||
    height > 200
  )
    throw Error(
      "Enter head radius (0.1–200 mm) and underside height (0–200 mm).",
    );
  return { radius, height };
}
export function nozzleReview(profile = {}, input) {
  const head = headEnvelope(input);
  const diameters = String(profile.nozzle_diameter ?? "")
    .split(",")
    .map(Number);
  const diameter = (tool) =>
    diameters[tool] > 0 && diameters[tool] <= 2 ? diameters[tool] : 0;
  const cells = new Map(),
    hits = new Map();
  let peak = -Infinity,
    refs = 0,
    tests = 0,
    last = 0,
    limited = false,
    serial = 0;
  function bins(x, y, u, v, pad, visit) {
    const i0 = Math.floor((Math.min(x, u) - pad) / 8),
      i1 = Math.floor((Math.max(x, u) + pad) / 8);
    const j0 = Math.floor((Math.min(y, v) - pad) / 8),
      j1 = Math.floor((Math.max(y, v) + pad) / 8);
    if (
      !Number.isSafeInteger(i0) ||
      !Number.isSafeInteger(i1) ||
      !Number.isSafeInteger(j0) ||
      !Number.isSafeInteger(j1) ||
      (i1 - i0 + 1) * (j1 - j0 + 1) > 200000
    ) {
      limited = true;
      return;
    }
    for (let i = i0; i <= i1 && !limited; i++)
      for (let j = j0; j <= j1 && !limited; j++) visit(i + "," + j);
  }
  function observe(x, y, u, v, deposit, arc, s, rate, z) {
    if (limited || z == null || s.Z == null) return;
    // Compare against the peak before this move. A climb cannot hit itself.
    const priorPeak = peak;
    if (deposit) peak = Math.max(peak, z, s.Z);
    if (priorPeak - Math.min(z, s.Z) <= threshold + eps) return;
    last = s.line;
    chords(x, y, u, v, z, s.Z, arc, (a, b, c, d, h, k) => {
      const candidate = {
        diameter: diameter(s.tool),
        deposit,
        x: a,
        y: b,
        dx: c - a,
        dy: d - b,
        z: h,
        end: k,
        layer: s.layer,
        line: s.line,
        arc: !!arc,
      };
      const pad =
        head && priorPeak - Math.min(h, k) > head.height + threshold + eps
          ? Math.max(head.radius, candidate.diameter / 2)
          : candidate.diameter / 2;
      bins(a, b, c, d, pad, (key) => {
        if (++refs > 200000) {
          limited = true;
          return;
        }
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(candidate);
      });
    });
  }
  function check(x, y, u, v, deposit, arc, s, rate, z) {
    if (!deposit || limited || s.line >= last || z == null || s.Z == null)
      return;
    chords(x, y, u, v, z, s.Z, arc, (a, b, c, d, h, k) => {
      serial++;
      const width = s.beadWidth || diameter(s.tool);
      bins(a, b, c, d, width / 2, (key) => {
        const list = cells.get(key);
        if (!list) return;
        for (const t of list) {
          if (++tests > 5000000) {
            limited = true;
            break;
          }
          if (s.line >= t.line || hits.has(t.line) || t.seen === serial)
            continue;
          t.seen = serial;
          const hit =
            crossing(t, a, b, c, d, h, k) ??
            footprint(t, a, b, c, d, h, k, width, !s.beadWidth) ??
            (head && footprint(t, a, b, c, d, h, k, width, !s.beadWidth, head));
          if (hit) {
            hits.set(t.line, {
              ...hit,
              line: t.line,
              ...(t.deposit ? { deposit: true } : {}),
              layer: t.layer,
              source: s.line,
              sourceLayer: s.layer,
              arc: t.arc || !!arc,
            });
            if (hits.size >= 100) {
              limited = true;
              break;
            }
          }
        }
      });
    });
  }
  return {
    observe,
    finish(replay) {
      if (cells.size && !limited) replay(check);
      return {
        ...(head ? { head } : {}),
        hits: [...hits.values()].sort((a, b) => a.line - b.line),
        limited,
      };
    },
  };
}
