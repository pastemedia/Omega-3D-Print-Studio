// Segment parameters are fractions of travel and deposition respectively.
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
function chords(x, y, u, v, z, end, arc, visit) {
  if (!arc) return visit(x, y, u, v, z, end);
  let i = 0;
  arc.trace((a, b, c, d) => {
    const start = z + ((end - z) * i) / arc.count;
    visit(a, b, c, d, start, z + ((end - z) * ++i) / arc.count);
  });
}

// Index only travels below the highest printed Z. Ordinary monotonic jobs
// require no second replay and store no deposition geometry.
export function nozzleReview() {
  const cells = new Map(),
    hits = new Map();
  let peak = -Infinity,
    refs = 0,
    tests = 0,
    last = 0,
    limited = false,
    serial = 0;
  function bins(x, y, u, v, visit) {
    const i0 = Math.floor(Math.min(x, u) / 8),
      i1 = Math.floor(Math.max(x, u) / 8);
    const j0 = Math.floor(Math.min(y, v) / 8),
      j1 = Math.floor(Math.max(y, v) / 8);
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
    if (deposit) {
      peak = Math.max(peak, z, s.Z);
      return;
    }
    if (peak - Math.min(z, s.Z) <= threshold + eps) return;
    last = s.line;
    chords(x, y, u, v, z, s.Z, arc, (a, b, c, d, h, k) => {
      const candidate = {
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
      bins(a, b, c, d, (key) => {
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
      bins(a, b, c, d, (key) => {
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
          const hit = crossing(t, a, b, c, d, h, k);
          if (hit) {
            hits.set(t.line, {
              ...hit,
              line: t.line,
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
        hits: [...hits.values()].sort((a, b) => a.line - b.line),
        limited,
      };
    },
  };
}
