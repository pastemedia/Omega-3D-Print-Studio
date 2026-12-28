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

export function planCorners(
  edges,
  corners,
  chosen,
  radius,
  radii,
  transition = false,
) {
  const selected = new Set(chosen);
  const ends = new Map();
  const plan = [];
  for (const corner of corners) {
    if (!corner.ids.every((i) => selected.has(i))) continue;
    const entries = corner.ids.map((id) => {
      const edge = edges[id];
      const side = edge.a.distanceTo(corner.p) < 1e-5 ? 0 : 1;
      const pair = radii[id] ?? [radius, radius];
      if (![pair[0], pair[1]].every((r) => Number.isFinite(r) && r > 0))
        throw Error("Use positive radii.");
      return { id, side, pair };
    });
    const r = Math.max(...entries.map(({ pair, side }) => pair[side]));
    for (const { id, side, pair } of entries) {
      if (!transition && (pair[0] !== r || pair[1] !== r))
        throw Error(
          "Three edges at a shared corner need the same constant radius. Enable radius transitions to blend unequal sizes.",
        );
      if (!ends.has(id)) ends.set(id, [0, 0]);
      ends.get(id)[side] = r;
    }
    plan.push({ ...corner, r });
  }
  const profiles = new Map();
  for (const [id, [left, right]] of ends) {
    const { a, b } = edges[id];
    const length = a.distanceTo(b);
    const [r, s] = radii[id] ?? [radius, radius];
    const start = left === r ? left : 2 * left;
    const end = right === s ? right : 2 * right;
    if (start + end >= length - 1e-6)
      throw Error(
        "Corner radius exceeds the available edge length. Reduce the radius or select fewer corners.",
      );
    if ((!left || left === r) && (!right || right === s) && r === s) continue;
    const stations = [[0, left || r]];
    function extend(z, value) {
      const [prev, base] = stations.at(-1);
      if (z === prev) return;
      const steps = value === base ? 1 : 16;
      for (let j = 1; j <= steps; j++) {
        const t = j / steps;
        stations.push([
          prev + (z - prev) * t,
          base + (value - base) * t * t * (3 - 2 * t),
        ]);
      }
    }
    extend(left, left);
    extend(start, r);
    extend(length - end, s);
    extend(length - right, right || s);
    extend(length, right || s);
    profiles.set(id, stations);
  }
  return { plan, profiles };
}

// Stitch scaled sections explicitly so each spherical tangent plane lands
// on an exact station and long edges need no extra subdivisions.
export function transitionTool(k, profile, base, stations) {
  const xyz = [],
    faces = [],
    n = profile.length;
  for (const [z, radius] of stations) {
    for (const [x, y] of profile)
      xyz.push((x * radius) / base, (y * radius) / base, z);
  }
  for (let row = 0; row < stations.length - 1; row++) {
    for (let i = 0; i < n; i++) {
      const a = row * n + i,
        b = row * n + ((i + 1) % n);
      faces.push(a, b, b + n, a, b + n, a + n);
    }
  }
  const end = (stations.length - 1) * n;
  for (const [a, b, c] of k.triangulate([profile]))
    faces.push(c, b, a, end + a, end + b, end + c);
  return new k.Manifold(
    new k.Mesh({
      numProp: 3,
      vertProperties: Float32Array.from(xyz),
      triVerts: Uint32Array.from(faces),
    }),
  );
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
