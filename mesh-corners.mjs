import { Matrix4, Vector3 } from "three";

export function findCorners(edges) {
  if (!edges.some((e) => !e.inside && Math.abs(e.half - Math.PI / 4) <= 1e-6))
    return [];
  const joints = new Map();
  edges.forEach(({ a, b }, id) => {
    for (const p of [a, b]) {
      const key = p
        .toArray()
        .map((n) => Math.round(n * 1e5))
        .join(",");
      if (!joints.has(key)) joints.set(key, { p, ids: [] });
      joints.get(key).ids.push(id);
    }
  });
  const corners = [];
  for (const { p, ids } of joints.values()) {
    if (
      ids.length !== 3 ||
      ids.some(
        (id) =>
          edges[id].inside || Math.abs(edges[id].half - Math.PI / 4) > 1e-6,
      )
    )
      continue;
    const axes = ids.map((i) => {
      const { a, b } = edges[i];
      return p
        .clone()
        .sub(p.distanceTo(a) < 1e-5 ? b : a)
        .normalize();
    });
    // Each edge's outward bisector must agree with the two opposite axes.
    if (
      !axes.every((u, i) => {
        const v = axes[(i + 1) % 3],
          w = axes[(i + 2) % 3];
        return (
          Math.abs(u.dot(v)) < 1e-6 &&
          v.clone().add(w).normalize().distanceTo(edges[ids[i]].x) < 1e-5
        );
      })
    )
      continue;
    if (axes[0].clone().cross(axes[1]).dot(axes[2]) < 0) axes.reverse();
    corners.push({ p, ids, axes });
  }
  return corners;
}

export function planCorners(edges, corners, chosen, radius, radii) {
  const selected = new Set(chosen);
  const used = new Map();
  const plan = [];
  for (const corner of corners) {
    if (!corner.ids.every((i) => selected.has(i))) continue;
    const r = radii[corner.ids[0]]?.[0] ?? radius;
    if (!Number.isFinite(r) || r <= 0) throw Error("Use positive radii.");
    for (const id of corner.ids) {
      const [start, end] = radii[id] ?? [radius, radius];
      if (start !== r || end !== r)
        throw Error(
          "Three edges at a shared corner need the same constant radius.",
        );
      const { a, b } = edges[id];
      const span = (used.get(id) ?? 0) + r;
      if (span >= a.distanceTo(b) - 1e-6)
        throw Error("Corner radius exceeds the available edge length.");
      used.set(id, span);
    }
    plan.push({ ...corner, r });
  }
  return plan;
}

// A triangular spherical grid shares its three borders with the quarter arcs
// on the straight edges. The octant is convex, so a hull closes all three caps.
export function cornerTool(k, steps) {
  const points = [[0, 0, 0]];
  for (let i = 0; i <= steps; i++)
    for (let j = 0; j <= steps - i; j++) {
      points.push(
        new Vector3(
          ...[i, j, steps - i - j].map((n) =>
            Math.sin((n * Math.PI) / (2 * steps)),
          ),
        )
          .normalize()
          .toArray(),
      );
    }
  const sphere = k.Manifold.hull(points);
  const box = k.Manifold.cube(1.05);
  try {
    return box.subtract(sphere);
  } finally {
    box.delete();
    sphere.delete();
  }
}

export function blendCorner(body, tool, { p, axes, r }) {
  const center = p.clone();
  for (const v of axes) center.addScaledVector(v, -r);
  const frame = new Matrix4()
    .makeBasis(...axes)
    .scale(new Vector3(r, r, r))
    .setPosition(center);
  const placed = tool.transform(frame.elements);
  let result;
  try {
    result = body.subtract(placed);
    // Difference between a tricylinder octant and a sphere octant.
    const expected = (2 - Math.SQRT2 - Math.PI / 6) * r ** 3;
    const removed = body.volume() - result.volume();
    if (!(removed > 0) || Math.abs(removed - expected) > expected * 0.05)
      throw Error("Corner clearance check failed. Reduce the radius.");
    return result;
  } catch (error) {
    result?.delete();
    throw error;
  } finally {
    placed.delete();
  }
}
