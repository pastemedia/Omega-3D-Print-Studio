export function defaults(type) {
  if (type === "Sketch")
    return {
      type,
      height: 12,
      round: 0,
      points: [
        [0, 0],
        [64, 0],
        [64, 24],
        [38, 42],
        [0, 42],
      ],
      rules: ["H", "V", "", "H", "V"],
      lengths: [64, 24, 0, 38, 42],
    };
  if (type === "Loft")
    return {
      type,
      width: 64,
      depth: 48,
      topWidth: 34,
      topDepth: 30,
      height: 70,
      twist: 32,
      shift: 12,
      waist: 80,
      corner: 6,
      ruled: false,
    };
  if (type === "Sweep")
    return {
      type,
      section: "Circle",
      diameter: 12,
      span: 55,
      height: 65,
      reach: 32,
    };
  return {
    type,
    width: 60,
    depth: 44,
    height: 25,
    group: "Vertical",
    radius: 4,
    end: 7,
  };
}
function assert(condition, msg) {
  if (!condition) throw Error(msg);
}
export function solve(feature) {
  const { points, rules, lengths } = feature;
  const n = points.length;
  assert(
    n >= 3 && n <= 20 && rules.length === n && lengths.length === n,
    "Sketch needs 3–20 vertices.",
  );
  assert(
    points.every(
      (p) =>
        p.length === 2 &&
        p.every((v) => Number.isFinite(v) && Math.abs(v) <= 1000),
    ),
    "Invalid vertex.",
  );
  assert(
    lengths.every((l) => Number.isFinite(l) && l >= 0 && l <= 1000) &&
      rules.every((r) => ["", "H", "V", "Equal"].includes(r)),
    "Invalid constraint.",
  );
  const p = points.map((q) => q.slice());
  // Alternating projections onto axis and length constraints. The first point is fixed.
  for (let iteration = 0; iteration < 600; iteration++) {
    let error = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n,
        a = p[i],
        b = p[j];
      const adjust = (axis, diff) => {
        error = Math.max(error, Math.abs(diff));
        if (i) a[axis] += diff * (j ? 0.5 : 1);
        if (j) b[axis] -= diff * (i ? 0.5 : 1);
      };
      if (rules[i] === "H") adjust(1, b[1] - a[1]);
      if (rules[i] === "V") adjust(0, b[0] - a[0]);
      const dx = b[0] - a[0],
        dy = b[1] - a[1],
        len = Math.hypot(dx, dy);
      const target =
        rules[i] === "Equal"
          ? Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1])
          : lengths[i];
      if (target && len > 1e-9) {
        const f = 1 - target / len;
        adjust(0, dx * f);
        adjust(1, dy * f);
      }
    }
    if (error < 1e-7) break;
    assert(
      iteration < 599,
      "Conflicting or unresolved dimensions. Release an edge or change its length.",
    );
  }
  const cross = (a, b, c) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < n; i++) {
    const a = p[i],
      b = p[(i + 1) % n];
    assert(Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.05, "An edge collapsed.");
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = p[j],
        d = p[(j + 1) % n];
      assert(
        !(
          cross(a, b, c) * cross(a, b, d) <= 0 &&
          cross(c, d, a) * cross(c, d, b) <= 0 &&
          [0, 1].every(
            (k) =>
              Math.max(Math.min(a[k], b[k]), Math.min(c[k], d[k])) <=
              Math.min(Math.max(a[k], b[k]), Math.max(c[k], d[k])),
          )
        ),
        "Sketch edges intersect.",
      );
    }
  }
  return p;
}
export function validateFeature(f) {
  const spec = defaults(f.type);
  assert(spec.type === f.type, "Unsupported feature.");
  for (const [k, v] of Object.entries(spec)) {
    if (typeof v === "number")
      assert(
        Number.isFinite(f[k]) &&
          Math.abs(f[k]) <= 1000 &&
          (["shift", "twist"].includes(k) ||
            (k === "round" ? f[k] >= 0 : f[k] >= 0.1)),
        "Check " + k + " in millimetres.",
      );
  }
  if (f.type === "Sketch") solve(f);
  if (f.type === "Fillet") {
    assert(
      ["Vertical", "Top", "Bottom", "All"].includes(f.group),
      "Invalid edge set.",
    );
    assert(
      Math.max(f.radius, f.end) * 2 < Math.min(f.width, f.depth, f.height),
      "Use radii below half the smallest dimension.",
    );
    if (f.group !== "Vertical")
      assert(f.radius === f.end, "Variable radii require vertical edges.");
  }
  if (f.type === "Sweep")
    assert(
      ["Circle", "Square"].includes(f.section) &&
        f.reach < f.height &&
        f.diameter < Math.min(f.span, f.height),
      "Reduce the section or tangent length.",
    );
  if (f.type === "Loft")
    assert(
      typeof f.ruled === "boolean" &&
        f.waist >= 30 &&
        f.waist <= 200 &&
        Math.abs(f.twist) <= 90 &&
        2 * f.corner < Math.min(f.width, f.depth, f.topWidth, f.topDepth),
      "Check corner radius, waist (30–200%) and twist (±90°).",
    );
}
export function moveGroup(parts, index, field, value) {
  const base = parts[index],
    delta = value - base[field],
    r = (delta * Math.PI) / 180;
  const { x, y } = base;
  for (const p of parts) {
    if (p !== base && (!base.group || base.group !== p.group)) continue;
    if (field === "angle") {
      const dx = p.x - x,
        dy = p.y - y;
      p.x = x + dx * Math.cos(r) - dy * Math.sin(r);
      p.y = y + dx * Math.sin(r) + dy * Math.cos(r);
    }
    p[field] += delta;
  }
}
export function mate(parts, i, j, mode, gap) {
  const a = parts[i],
    b = parts[j];
  assert(
    a && b && a !== b && (!a.group || a.group !== b.group),
    "Pick a component outside this assembly.",
  );
  assert(Number.isFinite(gap) && Math.abs(gap) <= 1000, "Invalid offset.");
  if (mode === "Stack" || mode === "Concentric") {
    moveGroup(parts, i, "x", b.x);
    moveGroup(parts, i, "y", b.y);
    if (mode === "Stack") moveGroup(parts, i, "z", b.z + b.h + gap);
  } else if (mode === "Side") {
    const half = (o) =>
      (Math.abs(o.w * Math.cos((o.angle * Math.PI) / 180)) +
        Math.abs(o.d * Math.sin((o.angle * Math.PI) / 180))) /
      2;
    moveGroup(parts, i, "x", b.x + half(a) + half(b) + gap);
    moveGroup(parts, i, "y", b.y);
    moveGroup(parts, i, "z", b.z);
  }
  const old = [a.group, b.group].filter(Boolean);
  const id = 1 + Math.max(0, ...parts.map((p) => p.group || 0));
  for (const p of parts)
    if (p === a || p === b || old.includes(p.group)) p.group = id;
}
export function featureOK(o) {
  if (o.group !== undefined && (!Number.isSafeInteger(o.group) || o.group < 1))
    return false;
  if (o.feature === undefined) return true;
  try {
    const f = o.feature;
    if (
      o.kind !== "Solid" ||
      !["Sketch", "Fillet", "Loft", "Sweep"].includes(f.type)
    )
      return false;
    if (Object.keys(f).some((k) => !Object.hasOwn(defaults(f.type), k)))
      return false;
    if (
      f.type === "Sketch" &&
      (![f.points, f.rules, f.lengths].every(Array.isArray) ||
        !f.points.every(Array.isArray))
    )
      return false;
    validateFeature(f);
    return true;
  } catch {
    return false;
  }
}
