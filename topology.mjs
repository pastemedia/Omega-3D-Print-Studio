import { Vector3, Triangle } from "three";
const edge = (a, b) => (a < b ? a + ":" + b : b + ":" + a);
function indexed(g) {
  const points = [],
    map = new Map(),
    faces = [];
  const src = g.attributes.position;
  const ids = Array.from({ length: src.count }, (_, i) => {
    const p = new Vector3().fromBufferAttribute(src, i);
    const key = p
      .toArray()
      .map((x) => Math.round(x * 1e5))
      .join();
    if (!map.has(key)) map.set(key, points.push(p) - 1);
    return map.get(key);
  });
  const tri = g.index ? Array.from(g.index.array, (i) => ids[i]) : ids;
  for (let i = 0; i < tri.length; i += 3) faces.push(tri.slice(i, i + 3));
  return { points, faces };
}
export function inspectMesh(g) {
  const { points, faces } = indexed(g),
    edges = new Map();
  let degenerate = 0,
    area = 0;
  for (const f of faces) {
    const size = new Triangle(...f.map((i) => points[i])).getArea();
    area += size;
    if (size < 1e-9) degenerate++;
    f.forEach((a, i) => {
      const k = edge(a, f[(i + 1) % 3]);
      edges.set(k, (edges.get(k) || 0) + 1);
    });
  }
  const counts = [...edges.values()];
  return {
    vertices: points.length,
    faces: faces.length,
    area,
    degenerate,
    boundary: counts.filter((n) => n === 1).length,
    nonmanifold: counts.filter((n) => n > 2).length,
  };
}
// Mark edges locally, then bisect every incident face including neighbours
// outside the footprint so the transition has no hanging vertices.
export function refineLocal(g, samples, radius, detail) {
  if (!(detail >= 0.2 && detail <= 25 && radius >= 0.5 && radius <= 100))
    throw Error("Detail must be 0.2–25 mm and radius 0.5–100 mm.");
  let { points, faces } = indexed(g);
  const closest = new Vector3();
  for (let pass = 0; pass < 20; pass++) {
    const mid = new Map();
    for (const f of faces) {
      const t = new Triangle(...f.map((i) => points[i]));
      if (
        !samples.some(
          (p) =>
            t.closestPointToPoint(p, closest).distanceToSquared(p) <=
            radius * radius,
        )
      )
        continue;
      f.forEach((a, i) => {
        const b = f[(i + 1) % 3],
          k = edge(a, b);
        if (!mid.has(k) && points[a].distanceTo(points[b]) > detail)
          mid.set(k, points.push(points[a].clone().lerp(points[b], 0.5)) - 1);
      });
    }
    if (!mid.size) break;
    const next = [];
    function split(f) {
      // A fully marked triangle has four similar children. Sequential
      // bisection here produces slivers and needless refinement passes.
      const [a, b, c] = f;
      const ab = mid.get(edge(a, b)),
        bc = mid.get(edge(b, c)),
        ca = mid.get(edge(c, a));
      if (ab !== undefined && bc !== undefined && ca !== undefined) {
        next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
        return;
      }
      for (let i = 0; i < 3; i++) {
        const a = f[i],
          b = f[(i + 1) % 3],
          c = f[(i + 2) % 3],
          m = mid.get(edge(a, b));
        if (m !== undefined) {
          split([a, m, c]);
          split([m, b, c]);
          return;
        }
      }
      next.push(f);
    }
    for (const f of faces) {
      split(f);
      if (next.length > 100000)
        throw Error("Increase detail size to stay below 100,000 triangles.");
    }
    faces = next;
  }
  return {
    vertProperties: Float32Array.from(points.flatMap((p) => p.toArray())),
    triVerts: Uint32Array.from(faces.flat()),
  };
}
