import { Matrix4, Vector3, Triangle } from "three";

// Extract convex creases directly on a consistently wound triangle soup.
// Join collinear segments only when both adjacent face planes agree.
function creases(points) {
  const key = (v) =>
    v
      .toArray()
      .map((n) => Math.round(n * 1e5))
      .join(",");
  const pending = new Map(),
    groups = new Map();
  for (let i = 0; i < points.length; i += 9) {
    const f = [0, 3, 6].map((k) => new Vector3().fromArray(points, i + k));
    const n = new Triangle(...f).getNormal(new Vector3());
    for (let j = 0; j < 3; j++) {
      const a = f[j],
        b = f[(j + 1) % 3],
        u = key(a),
        v = key(b);
      const other = pending.get(v + "|" + u);
      if (!other) {
        pending.set(u + "|" + v, n);
        continue;
      }
      pending.delete(v + "|" + u);
      const z = b.clone().sub(a).normalize();
      if (n.clone().cross(other).dot(z) < 1e-5) continue;
      const x = n.clone().add(other).normalize(),
        half = n.angleTo(other) / 2;
      if ([z.x, z.y, z.z].find((c) => Math.abs(c) > 1e-6) < 0) z.negate();
      const id = [
        key(z),
        key(x),
        key(a.clone().cross(z)),
        Math.round(half * 1e5),
      ].join("|");
      if (!groups.has(id)) groups.set(id, []);
      groups
        .get(id)
        .push({
          a: a.dot(z) < b.dot(z) ? a : b,
          b: a.dot(z) < b.dot(z) ? b : a,
          z,
          x,
          half,
        });
    }
  }
  const edges = [];
  for (const group of groups.values()) {
    group.sort((p, q) => p.a.dot(p.z) - q.a.dot(q.z));
    let last;
    for (const e of group) {
      if (last && last.b.distanceTo(e.a) < 1e-5) last.b = e.b;
      else {
        edges.push(e);
        last = e;
      }
    }
  }
  if (!edges.length) throw Error("No convex creases found. Try Edge fillet.");
  return edges;
}

export function meshRoundSession(k, points) {
  const edges = creases(points);
  return ({ chosen, radius, radii = {} }) => {
    if (!chosen)
      return { lines: edges.map((e) => [e.a.toArray(), e.b.toArray()]) };
    const owned = [];
    const own = (m) => {
      owned.push(m);
      return m;
    };
    try {
      const raw = new k.Mesh({
        numProp: 3,
        vertProperties: points,
        triVerts: Uint32Array.from({ length: points.length / 3 }, (_, i) => i),
      });
      let body = own(new k.Manifold(raw.merge()));
      const volume = body.volume();
      for (const i of chosen) {
        const { a, b, x, z, half } = edges[i];
        const [r, s] = radii[i] ?? [radius, radius];
        if (![r, s].every((v) => Number.isFinite(v) && v > 0))
          throw Error("Use positive radii.");
        // The centre of the tangent arc lies r / cos(half) inside the edge.
        const span = Math.sin(half),
          offset = 1 / Math.cos(half),
          steps = Math.max(6, Math.ceil(half * 24));
        const profile = [];
        for (let j = 0; j <= steps; j++) {
          const t = half * (1 - (2 * j) / steps);
          profile.push([r * (Math.cos(t) - offset), r * Math.sin(t)]);
        }
        profile.push([r * 0.25, -r * span], [r * 0.25, r * span]);
        const matrix = new Matrix4()
          .makeBasis(x, z.clone().cross(x), z)
          .setPosition(a);
        const cutter = own(
          k.Manifold.extrude([profile], a.distanceTo(b), 0, 0, [s / r, s / r]),
        );
        const tool = own(cutter.transform(matrix.elements));
        body = own(body.subtract(tool));
      }
      if (
        body.isEmpty() ||
        !(body.volume() < volume - 1e-7) ||
        body.numTri() > 100000
      )
        throw Error("No usable rounding. Check edge selection and radius.");
      const data = body.getMesh(),
        out = new Float32Array(data.triVerts.length * 3);
      data.triVerts.forEach((id, i) =>
        out.set(data.vertProperties.subarray(id * 3, id * 3 + 3), i * 3),
      );
      return { points: out };
    } finally {
      for (const m of owned.reverse()) m.delete();
    }
  };
}
