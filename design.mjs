import { settleSketch } from "./sketch-review.mjs";
import { center, solveSurface, validAnchor } from "./pose.mjs";
import { relative, solvePose, rotateParts } from "./pose.mjs";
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
      dimensions: undefined,
      locks: undefined,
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
// Set an initial guess without adding a permanent direction constraint.
// Follow the same anchor convention as the projection and coupled solvers.
export function startDirection(feature, index, degrees) {
  const dim = feature.dimensions?.[index];
  assert(
    dim?.kind === "Distance" &&
      Number.isFinite(dim.value) &&
      dim.value > 0 &&
      dim.value <= 2000,
    "Enter a positive distance up to 2000 mm.",
  );
  assert(
    Number.isFinite(degrees) && Math.abs(degrees) <= 360,
    "Enter a starting angle between −360° and 360°.",
  );
  const { a, b, value } = dim;
  assert(
    a !== b && feature.points[a] && feature.points[b],
    "Choose two different vertices.",
  );
  const freeA = a !== 0 && !feature.locks?.[a],
    freeB = b !== 0 && !feature.locks?.[b];
  assert(freeA || freeB, "Both points are pinned. Release one point first.");
  const out = feature.points.map((p) => p.slice());
  const t = (degrees * Math.PI) / 180;
  for (const [axis, unit] of [Math.cos(t), Math.sin(t)].entries()) {
    const delta =
      out[b][axis] - out[a][axis] - value * (Math.abs(unit) < 1e-14 ? 0 : unit);
    if (freeA) out[a][axis] += delta * (freeB ? 0.5 : 1);
    if (freeB) out[b][axis] -= delta * (freeA ? 0.5 : 1);
  }
  assert(
    [a, b].every((i) =>
      out[i].every((v) => Number.isFinite(v) && Math.abs(v) <= 1000),
    ),
    "Starting position exceeds the sketch coordinate range.",
  );
  return out;
}
export function solve(feature) {
  const { points, rules, lengths } = feature;
  const n = points.length;
  const locks =
    feature.locks === undefined ? Array(n).fill(false) : feature.locks;
  assert(
    Array.isArray(locks) &&
      locks.length === n &&
      locks.every((x) => typeof x === "boolean"),
    "Invalid sketch anchors.",
  );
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
      rules.every(
        (r) =>
          typeof r === "string" &&
          (/^(Equal|EqualParallel|EqualPerpendicular|Parallel|Perpendicular):\d{1,2}$/.test(
            r,
          ) ||
            (/^Turn:\d{1,2}:-?\d{1,3}(\.\d+)?$/.test(r) &&
              Math.abs(+r.split(":")[2]) <= 360) ||
            ["", "H", "V", "Equal", "Parallel", "Perpendicular"].includes(r) ||
            (/^Angle:-?\d{1,3}(\.\d+)?$/.test(r) &&
              Math.abs(+r.slice(6)) <= 360)),
      ),
    "Invalid constraint.",
  );
  const refs = rules.map((r, i) => {
    const [kind, index = "0", degrees] = r.split(":");
    const ref = Number(index);
    if (
      [
        "Equal",
        "EqualParallel",
        "EqualPerpendicular",
        "Parallel",
        "Perpendicular",
        "Turn",
      ].includes(kind)
    )
      assert(
        ref >= 0 && ref < n && ref !== i,
        "Choose another reference edge.",
      );
    return { kind, ref, turn: +degrees };
  });
  const dimensions = feature.dimensions === undefined ? [] : feature.dimensions;
  assert(
    Array.isArray(dimensions) &&
      dimensions.length <= 40 &&
      dimensions.every(
        (d) =>
          d &&
          ["Distance", "ΔX", "ΔY"].includes(d.kind) &&
          [d.a, d.b].every((j) => Number.isInteger(j) && j >= 0 && j < n) &&
          d.a !== d.b &&
          Number.isFinite(d.value) &&
          Math.abs(d.value) <= 2000 &&
          (d.kind !== "Distance" || d.value > 0),
      ),
    "Check point dimensions and vertex references.",
  );
  const p = points.map((q) => q.slice());
  // Alternating projections onto axis and length constraints. The first point is fixed.
  for (let iteration = 0; iteration < 601; iteration++) {
    let error = 0;
    const residuals = iteration >= 599 ? new Map() : null;
    const letter = (i) => String.fromCharCode(65 + i);
    function track(diff, i, j, dim) {
      const amount = Math.abs(diff);
      error = Math.max(error, amount);
      if (!residuals || amount < 1e-7) return;
      const name =
        dim === undefined
          ? "edge " + letter(i) + letter(j)
          : "Dimension " + (dim + 1) + " (" + letter(i) + letter(j) + ")";
      residuals.set(name, Math.max(amount, residuals.get(name) ?? 0));
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n,
        a = p[i],
        b = p[j];
      const adjust = (axis, diff) => {
        track(diff, i, j);
        const freeA = i && !locks[i],
          freeB = j && !locks[j];
        if (freeA) a[axis] += diff * (freeB ? 0.5 : 1);
        if (freeB) b[axis] -= diff * (freeA ? 0.5 : 1);
      };
      if (rules[i] === "H") adjust(1, b[1] - a[1]);
      if (rules[i] === "V") adjust(0, b[0] - a[0]);
      const { kind: rule, ref, turn } = refs[i];
      const start = p[ref],
        end = p[(ref + 1) % n];
      if (
        [
          "EqualParallel",
          "EqualPerpendicular",
          "Parallel",
          "Perpendicular",
          "Turn",
        ].includes(rule) ||
        rule === "Angle"
      ) {
        const directed = rule === "Angle" || rule === "Turn";
        const t =
          rule === "Angle"
            ? (+rules[i].slice(6) * Math.PI) / 180
            : Math.atan2(end[1] - start[1], end[0] - start[0]) +
              (rule === "Turn"
                ? (turn * Math.PI) / 180
                : rule.endsWith("Parallel")
                  ? 0
                  : Math.PI / 2);
        const x = b[0] - a[0],
          y = b[1] - a[1],
          u = Math.cos(t),
          v = Math.sin(t);
        const target =
          (rule.startsWith("Equal")
            ? Math.hypot(end[0] - start[0], end[1] - start[1])
            : lengths[i] || Math.hypot(x, y)) *
          (!directed && x * u + y * v < 0 ? -1 : 1);
        adjust(0, x - u * target);
        adjust(1, y - v * target);
      }
      const dx = b[0] - a[0],
        dy = b[1] - a[1],
        len = Math.hypot(dx, dy);
      const target = rule.startsWith("Equal")
        ? Math.hypot(end[0] - start[0], end[1] - start[1])
        : lengths[i];
      if (target && len > 1e-9) {
        const f = 1 - target / len;
        adjust(0, dx * f);
        adjust(1, dy * f);
      }
    }
    let waiting;
    for (const [index, { a, b, kind, value }] of dimensions.entries()) {
      const dx = p[b][0] - p[a][0],
        dy = p[b][1] - p[a][1];
      const length = Math.hypot(dx, dy);
      if (kind === "Distance" && length <= 1e-10) {
        // A later offset or another dimension may establish a direction.
        waiting ??= { a, b, index };
        continue;
      }
      const delta =
        kind === "Distance"
          ? [dx * (1 - value / length), dy * (1 - value / length)]
          : kind === "ΔX"
            ? [dx - value, 0]
            : [0, dy - value];
      const freeA = a && !locks[a],
        freeB = b && !locks[b];
      for (let axis = 0; axis < 2; axis++) {
        track(delta[axis], a, b, index);
        if (freeA) p[a][axis] += delta[axis] * (freeB ? 0.5 : 1);
        if (freeB) p[b][axis] -= delta[axis] * (freeA ? 0.5 : 1);
      }
    }
    if (waiting) {
      const { a, b, index } = waiting;
      const id =
        "Dimension " + (index + 1) + " (" + letter(a) + letter(b) + ")";
      assert(
        (a && !locks[a]) || (b && !locks[b]),
        id + " has coincident pinned points. Release one point.",
      );
      if (
        Math.hypot(p[b][0] - p[a][0], p[b][1] - p[a][1]) <= 1e-10 &&
        (error < 1e-7 || iteration === 600)
      )
        throw Error(
          id + " needs a direction. Set a start angle or enter signed offsets.",
        );
      track(Math.max(1e-7, dimensions[index].value), a, b, index);
    }
    if (error < 1e-7) break;
    if (residuals) {
      // Verify the fallback through one complete pass of the original rules.
      if (iteration === 599) {
        const candidate = settleSketch(feature, p);
        if (candidate) {
          p.splice(0, n, ...candidate);
          continue;
        }
      }
      const suspects = [...residuals]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([name]) => name);
      throw Error(
        "Conflicting or unresolved dimensions. Check " +
          (suspects.join(", ") || "edge lengths and anchors") +
          ".",
      );
    }
  }
  // A nearly flat triangle can meet a length tolerance even when the
  // specified sides imply a line. Require positive triangle-inequality slack.
  if (n === 3) {
    const [a, b, c] = p
      .map(([x, y], i) =>
        Math.hypot(x - p[(i + 1) % 3][0], y - p[(i + 1) % 3][1]),
      )
      .sort((u, v) => u - v);
    assert(
      a + b - c > 1e-10,
      "Sketch triangle is flat or too close to collapse.",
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
  if (f.operations !== undefined) {
    assert(
      Array.isArray(f.operations) && f.operations.length <= 24,
      "Use at most 24 operations.",
    );
    f.operations.forEach((op, i) => {
      assert(
        op &&
          Object.keys(op).length === 6 &&
          ["Hole", "Pocket", "Boss"].includes(op.kind) &&
          typeof op.enabled === "boolean" &&
          [op.x, op.y, op.diameter, op.depth].every(
            (v) => Number.isFinite(v) && Math.abs(v) <= 1000,
          ) &&
          op.diameter >= 0.1 &&
          op.depth >= 0.1,
        "Check operation " + (i + 1) + " coordinates, diameter and depth.",
      );
    });
  }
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
  if (
    ["roll", "pitch", "angle"].includes(field) &&
    (field !== "angle" || parts.some((p) => p.roll || p.pitch))
  )
    return rotateParts(parts, parts[index], field, value);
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
export function mate(parts, i, j, mode, gap, picks) {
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
  const moving = tree(parts, a),
    fixed = tree(parts, b);
  delete moving.root.links;
  const constraint = joint(a, b, mode, gap);
  if (mode === "Surface")
    Object.assign(constraint, {
      pickA: picks?.[0],
      pickB: picks?.[1],
      turn: 0,
    });
  fixed.root.links = [...fixed.links, constraint, ...moving.links];
  const old = [a.group, b.group].filter(Boolean);
  const id = 1 + Math.max(0, ...parts.map((p) => p.group || 0));
  for (const p of parts)
    if (p === a || p === b || old.includes(p.group)) p.group = id;
  rebuild(parts);
}
export function featureOK(o) {
  if (
    ![o.roll, o.pitch].every(
      (v) => v === undefined || (Number.isFinite(v) && Math.abs(v) <= 1000),
    )
  )
    return false;
  if (
    o.family !== undefined &&
    (!Number.isSafeInteger(o.family) || o.family < 1)
  )
    return false;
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
    if (
      Object.keys(f).some(
        (k) => k !== "operations" && !Object.hasOwn(defaults(f.type), k),
      )
    )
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

// Store each tree once on its fixed component. Traverse either way when
// an existing subassembly is attached through a non-root member.
function joint(a, b, mode, gap) {
  return {
    a: a.uid,
    b: b.uid,
    mode,
    gap,
    angle: b.angle,
    ...relative(a, b),
    dx: a.x - b.x,
    dy: a.y - b.y,
    dz: a.z - b.z,
  };
}
function tree(parts, p) {
  const members = parts.filter(
    (q) => q === p || (p.group && p.group === q.group),
  );
  let id = Math.max(0, ...parts.map((q) => q.uid || 0));
  for (const q of members) q.uid ??= ++id;
  const root = members.find((q) => q.links) || p;
  return {
    root,
    links:
      root.links ||
      members.filter((q) => q !== root).map((q) => joint(q, root, "Keep", 0)),
  };
}
export function ungroup(p) {
  delete p.group;
  delete p.links;
  delete p.uid;
}
export function rebuild(parts, check = false) {
  const ids = new Map();
  for (const p of parts) {
    if (p.uid !== undefined) {
      assert(
        p.group && Number.isSafeInteger(p.uid) && p.uid > 0 && !ids.has(p.uid),
        "Invalid assembly identity",
      );
      ids.set(p.uid, p);
    }
  }
  for (const root of parts.filter((p) => p.links !== undefined)) {
    const members = parts.filter((p) => p.group === root.group);
    assert(
      Array.isArray(root.links) && root.links.length <= members.length + 15,
      "Invalid assembly size",
    );
    const links = root.links.filter((l) => l.mode !== "Loop"),
      loops = root.links.filter((l) => l.mode === "Loop");
    for (const link of links) {
      if (link.minGap === undefined) continue;
      assert(
        adjustable(link) &&
          Number.isFinite(link.minGap) &&
          link.minGap >= 0 &&
          link.minGap <= 1000,
        "Invalid minimum mate clearance.",
      );
      if (check || !loops.some((l) => isDriver(link, l))) checkMinimum(link);
    }
    for (const loop of loops) {
      assert(
        loop.minGap === undefined &&
          loop.a !== loop.b &&
          members.some((p) => p.uid === loop.a) &&
          members.some((p) => p.uid === loop.b) &&
          Number.isFinite(loop.distance) &&
          loop.distance > 0 &&
          loop.distance <= 4000 &&
          links.some((l) => isDriver(l, loop)),
        "Invalid loop closure",
      );
      checkLoopPath(
        links,
        loop.a,
        loop.b,
        links.find((l) => isDriver(l, loop)),
      );
    }

    assert(
      root.uid &&
        Array.isArray(links) &&
        links.length === members.length - 1 &&
        members.filter((p) => p.links !== undefined).length === 1,
      "Invalid assembly",
    );
    function propagate() {
      const seen = new Set([root]);
      while (seen.size < members.length) {
        const count = seen.size;
        for (const l of links) {
          const a = ids.get(l.a),
            b = ids.get(l.b);
          assert(
            members.includes(a) &&
              members.includes(b) &&
              [
                "Surface",
                "Stack",
                "Below",
                "Side",
                "Left",
                "Front",
                "Back",
                "Center",
                "Concentric",
                "Keep",
              ].includes(l.mode) &&
              (l.mode !== "Surface" ||
                (validAnchor(l.pickA) &&
                  validAnchor(l.pickB) &&
                  Number.isFinite(l.turn))) &&
              [l.roll, l.pitch].every(
                (v) =>
                  v === undefined || (Number.isFinite(v) && Math.abs(v) <= 360),
              ) &&
              (l.offset === undefined ||
                (Array.isArray(l.offset) &&
                  l.offset.length === 3 &&
                  l.offset.every(
                    (v) => Number.isFinite(v) && Math.abs(v) <= 10000,
                  ))) &&
              (l.turn === undefined ||
                (Number.isFinite(l.turn) && Math.abs(l.turn) <= 2000)) &&
              [l.angle, l.gap, l.dx, l.dy, l.dz].every(
                (x) => Number.isFinite(x) && Math.abs(x) <= 1e6,
              ),
            "Invalid mate",
          );
          if (seen.has(a) === seen.has(b)) continue;
          const forward = seen.has(b),
            fixed = forward ? b : a,
            moving = forward ? a : b,
            sign = forward ? 1 : -1;
          if (l.mode === "Surface") {
            if (!check) solveSurface(a, b, l, forward);
            seen.add(moving);
            continue;
          }
          if (
            !check &&
            (l.roll ||
              l.pitch ||
              fixed.roll ||
              fixed.pitch ||
              moving.roll ||
              moving.pitch)
          ) {
            solvePose(a, b, l, forward);
            seen.add(moving);
            continue;
          }
          if (!check && l.turn !== undefined)
            moving.angle = fixed.angle + sign * l.turn;
          const rot = b.angle - l.angle,
            rad = (rot * Math.PI) / 180;
          const half = (p, axis = 0) => {
            const t = ((p.angle - rot - axis) * Math.PI) / 180;
            return (
              (Math.abs(p.w * Math.cos(t)) + Math.abs(p.d * Math.sin(t))) / 2
            );
          };
          const x = ["Side", "Left"].includes(l.mode)
            ? (l.mode === "Left" ? -1 : 1) * (half(a) + half(b) + l.gap)
            : l.mode === "Keep"
              ? l.dx
              : 0;
          const y = ["Front", "Back"].includes(l.mode)
            ? (l.mode === "Front" ? -1 : 1) *
              (half(a, 90) + half(b, 90) + l.gap)
            : l.mode === "Keep"
              ? l.dy
              : 0;
          const z =
            l.mode === "Stack"
              ? b.h + l.gap
              : l.mode === "Below"
                ? -a.h - l.gap
                : l.mode === "Center"
                  ? (b.h - a.h) / 2
                  : ["Keep", "Concentric"].includes(l.mode)
                    ? l.dz
                    : 0;
          if (!check) {
            moving.x = fixed.x + sign * (x * Math.cos(rad) - y * Math.sin(rad));
            moving.y = fixed.y + sign * (x * Math.sin(rad) + y * Math.cos(rad));
            moving.z = fixed.z + sign * z;
          }
          seen.add(moving);
        }
        assert(seen.size > count, "Disconnected assembly");
      }
    }
    propagate();
    if (!check) {
      if (loops.length) closeLoops(ids, links, loops, propagate);
      for (const link of links) checkMinimum(link);
    }
  }
}
export function assembliesOK(parts) {
  try {
    rebuild(parts, true);
    return true;
  } catch {
    return false;
  }
}

// Split a cut tree into its surviving connected components. Prefer the
// old root in its component so subsequent edits keep the same anchor.
export function detachRemoved(parts, previous) {
  const lost = previous.filter((p) => p.group && !parts.includes(p));
  let group = Math.max(0, ...previous.map((p) => p.group || 0));
  for (const id of new Set(lost.map((p) => p.group))) {
    const root = previous.find((p) => p.group === id && p.links);
    if (!root) continue;
    const originalLoops = root.links.filter((l) => l.mode === "Loop");
    const nodes = parts.filter((p) => p.group === id);
    const byId = new Map(nodes.map((n) => [n.uid, n]));
    const links = root.links.filter(
      (l) => l.mode !== "Loop" && byId.has(l.a) && byId.has(l.b),
    );
    const remaining = new Set(nodes);
    while (remaining.size) {
      const anchor = remaining.has(root)
        ? root
        : remaining.values().next().value;
      const connected = new Set([anchor]);
      for (const p of connected) {
        remaining.delete(p);
        delete p.links;
        for (const l of links) {
          if (l.a === p.uid) connected.add(byId.get(l.b));
          if (l.b === p.uid) connected.add(byId.get(l.a));
        }
      }
      if (connected.size === 1) {
        ungroup(anchor);
        continue;
      }
      const next = anchor === root ? id : ++group;
      for (const p of connected) p.group = next;
      anchor.links = links.filter((l) => connected.has(byId.get(l.a)));
      for (const loop of originalLoops)
        if (
          connected.has(byId.get(loop.a)) &&
          connected.has(byId.get(loop.b)) &&
          anchor.links.some((l) => isDriver(l, loop))
        )
          anchor.links.push(loop);
    }
  }
}

// Occurrences share shape parameters and tessellation, but each has its own
// placement, appearance and mates. Editing any occurrence drives the family.
export function syncInstances(parts, source) {
  if (!source.family) return;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p === source || p.family !== source.family) continue;
    const { x, y, z, angle, roll, pitch, color, group, links, uid } = p;
    parts[i] = {
      ...source,
      x,
      y,
      z,
      angle,
      roll,
      pitch,
      color,
      finish: p.finish,
      group,
      links,
      uid,
    };
  }
}

export const adjustable = (l) =>
  ["Side", "Left", "Front", "Back", "Stack", "Below", "Surface"].includes(
    l.mode,
  );
function checkMinimum(link) {
  if (
    link.minGap !== undefined &&
    (!Number.isFinite(link.gap) || link.gap < link.minGap - 1e-8)
  )
    throw Error(
      link.mode +
        " mate needs at least " +
        link.minGap +
        " mm clearance. The proposed gap is " +
        Number(Number(link.gap).toFixed(6)) +
        " mm.",
    );
}
function isDriver(l, loop) {
  return adjustable(l) && l.a === loop.driverA && l.b === loop.driverB;
}
function checkLoopPath(links, a, b, driver) {
  const graph = new Set([a]);
  for (const id of graph)
    for (const l of links) {
      if (l === driver || l.mode === "Loop") continue;
      if (l.a === id) graph.add(l.b);
      if (l.b === id) graph.add(l.a);
    }
  assert(
    !graph.has(b),
    "Choose a clearance on the path between the selected parts.",
  );
}
export function addLoop(parts, i, j, index, distance) {
  const a = parts[i],
    b = parts[j],
    root = parts.find((p) => p.group === a.group && p.links);
  const driver = root?.links[index];
  assert(
    a !== b && root && a.group === b.group && driver && adjustable(driver),
    "Select two members and an adjustable mate.",
  );
  checkLoopPath(root.links, a.uid, b.uid, driver);
  root.links.push({
    mode: "Loop",
    a: a.uid,
    b: b.uid,
    driverA: driver.a,
    driverB: driver.b,
    distance,
  });
  try {
    rebuild(parts);
  } catch (error) {
    root.links.pop();
    throw error;
  }
}
// Each gap translates a branch with fixed orientation. Measure its effect on
// every centre vector once. Newton iterations then run on at most 16 vectors
// per constraint without repeatedly rebuilding the assembly.
function coupledGaps(loops, drivers, vector, propagate) {
  const n = loops.length;
  const origin = loops.map(vector);
  const gaps = drivers.map((d) => d.gap);
  const axes = drivers.map((driver, j) => {
    driver.gap = gaps[j] + 1;
    try {
      propagate();
      return loops.map((l, i) => vector(l).sub(origin[i]));
    } finally {
      driver.gap = gaps[j];
    }
  });
  const evaluate = (offsets) =>
    origin.map((v, i) => {
      const r = v.clone();
      offsets.forEach((x, j) => r.addScaledVector(axes[j][i], x));
      return r;
    });
  const error = (vectors) =>
    Math.max(
      ...vectors.map((r, i) => Math.abs(r.length() - loops[i].distance)),
    );
  let offsets = gaps.map(() => 0);
  for (let pass = 0; pass < 24; pass++) {
    const vectors = evaluate(offsets),
      residual = error(vectors);
    if (residual < 1e-7) return offsets.map((x, j) => gaps[j] + x);
    // Linearize squared centre distances. Pivot before eliminating a row.
    const rows = vectors.map((r, i) => [
      ...axes.map((column) => column[i].dot(r)),
      (loops[i].distance ** 2 - r.lengthSq()) / 2,
    ]);
    for (let j = 0; j < n; j++) {
      let pivot = j;
      for (let i = j + 1; i < n; i++)
        if (Math.abs(rows[i][j]) > Math.abs(rows[pivot][j])) pivot = i;
      if (Math.abs(rows[pivot][j]) < 1e-10) return null;
      [rows[j], rows[pivot]] = [rows[pivot], rows[j]];
      const divisor = rows[j][j];
      for (let k = j; k <= n; k++) rows[j][k] /= divisor;
      for (let i = 0; i < n; i++)
        if (i !== j) {
          const factor = rows[i][j];
          for (let k = j; k <= n; k++) rows[i][k] -= factor * rows[j][k];
        }
    }
    let step = 1;
    for (; step >= 1 / 1024; step /= 2) {
      const candidate = offsets.map((x, i) => x + step * rows[i][n]);
      if (
        candidate.every((x, i) => Math.abs(gaps[i] + x) <= 1000) &&
        error(evaluate(candidate)) < residual
      ) {
        offsets = candidate;
        break;
      }
    }
    if (step < 1 / 1024) return null;
  }
  return null;
}

// An adjustable gap translates one branch along a line. Intersect that
// line with the required distance sphere, choosing the nearest solution.
function closeLoops(ids, links, loops, propagate) {
  const vector = (l) => center(ids.get(l.a)).sub(center(ids.get(l.b)));
  const satisfied = (l) => Math.abs(vector(l).length() - l.distance) < 1e-5;
  if (loops.every(satisfied)) return;
  const drivers = loops.map((l) => links.find((d) => isDriver(d, l)));
  const initialGaps = drivers.map((d) => d.gap);
  const apply = (gaps) => {
    drivers.forEach((d, i) => (d.gap = gaps[i]));
    propagate();
  };
  try {
    if (loops.length > 1 && new Set(drivers).size === loops.length) {
      const next = coupledGaps(loops, drivers, vector, propagate);
      apply(next ?? initialGaps);
      if (loops.every(satisfied)) {
        drivers.forEach(checkMinimum);
        return;
      }
      if (next) apply(initialGaps);
    }
    for (let pass = 0; pass < 20; pass++) {
      for (const l of loops) {
        if (satisfied(l)) continue;
        const driver = links.find((d) => isDriver(d, l)),
          initial = driver.gap,
          r = vector(l);
        driver.gap = initial + 1;
        propagate();
        const axis = vector(l).sub(r);
        const aa = axis.lengthSq(),
          b = axis.dot(r),
          disc = b * b - aa * (r.lengthSq() - l.distance * l.distance);
        assert(
          aa > 1e-8 && disc >= -1e-7,
          "Loop distance unreachable with this clearance.",
        );
        const shift =
          (-b + (b >= 0 ? 1 : -1) * Math.sqrt(Math.max(0, disc))) / aa;
        driver.gap = initial + shift;
        if (
          loops.length === 1 &&
          driver.minGap !== undefined &&
          driver.gap < driver.minGap - 1e-8
        ) {
          const other =
            initial +
            (-b - (b >= 0 ? 1 : -1) * Math.sqrt(Math.max(0, disc))) / aa;
          if (other >= driver.minGap - 1e-8 && Math.abs(other) <= 1000)
            driver.gap = other;
        }
        checkMinimum(driver);
        assert(Math.abs(driver.gap) <= 1000, "Loop exceeds clearance limits.");
        propagate();
      }
      if (loops.every(satisfied)) {
        drivers.forEach(checkMinimum);
        return;
      }
    }
    throw Error(
      "Conflicting loop dimensions. Change a distance or its driving mate.",
    );
  } catch (error) {
    apply(initialGaps);
    throw error;
  }
}
