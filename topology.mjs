import { Box3, Vector3, Triangle } from "three";
const edge = (a, b) => (a < b ? a + ":" + b : b + ":" + a);
function indexed(g) {
  const points = [],
    map = new Map(),
    faces = [];
  const src = g.attributes.position;
  const ids = Array.from({ length: src.count }, (_, i) => {
    const p = new Vector3().fromBufferAttribute(src, i);
    const key =
      Math.round(p.x * 1e5) +
      "," +
      Math.round(p.y * 1e5) +
      "," +
      Math.round(p.z * 1e5);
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
// A sample can touch the interior of a large triangle without touching
// any vertex. Cull only disjoint boxes, then retain the exact sphere test.
function strokeTree(samples, radius) {
  const box = new Box3().setFromPoints(samples).expandByScalar(radius + 1e-8);
  if (samples.length <= 6) return { box, samples };
  const size = box.getSize(new Vector3());
  const axis =
    size.x >= size.y && size.x >= size.z ? "x" : size.y >= size.z ? "y" : "z";
  const sorted = samples.slice().sort((a, b) => a[axis] - b[axis]);
  const m = sorted.length >> 1;
  return {
    box,
    left: strokeTree(sorted.slice(0, m), radius),
    right: strokeTree(sorted.slice(m), radius),
  };
}
// Vertex IDs are bounded by the editable mesh limit. Pair them without
// allocating strings for each face on every subdivision pass.
function splitKey(a, b) {
  return Math.min(a, b) * 67108864 + Math.max(a, b);
}
// Mark edges locally, then bisect every incident face including neighbours
// outside the footprint so the transition has no hanging vertices.
export function refineLocal(g, samples, radius, detail) {
  if (!(detail >= 0.2 && detail <= 25 && radius >= 0.5 && radius <= 100))
    throw Error("Detail must be 0.2–25 mm and radius 0.5–100 mm.");
  let { points, faces } = indexed(g);
  const closest = new Vector3(),
    triangle = new Triangle(),
    bounds = new Box3(),
    tree = strokeTree(samples, radius);
  function intersects(node) {
    if (!bounds.intersectsBox(node.box)) return false;
    if (node.samples) {
      for (const sample of node.samples)
        if (
          triangle
            .closestPointToPoint(sample, closest)
            .distanceToSquared(sample) <=
          radius * radius
        )
          return true;
      return false;
    }
    return intersects(node.left) || intersects(node.right);
  }
  for (let pass = 0; pass < 20; pass++) {
    const mid = new Map(),
      marked = new Uint8Array(points.length);
    function mark(a, b) {
      const key = splitKey(a, b);
      if (mid.has(key)) return;
      mid.set(key, points.push(points[a].clone().lerp(points[b], 0.5)) - 1);
      marked[a] = marked[b] = 1;
    }
    for (const [a, b, c] of faces) {
      const u = points[a],
        v = points[b],
        w = points[c];
      const ab = u.distanceTo(v) > detail,
        bc = v.distanceTo(w) > detail,
        ca = w.distanceTo(u) > detail;
      if (!(ab || bc || ca)) continue;
      bounds.makeEmpty().expandByPoint(u).expandByPoint(v).expandByPoint(w);
      triangle.set(u, v, w);
      if (!intersects(tree)) continue;
      if (ab) mark(a, b);
      if (bc) mark(b, c);
      if (ca) mark(c, a);
    }
    if (!mid.size) break;
    const next = [];
    function split(f) {
      // A fully marked triangle has four similar children. Sequential
      // bisection here produces slivers and needless refinement passes.
      const [a, b, c] = f;
      const ab = mid.get(splitKey(a, b)),
        bc = mid.get(splitKey(b, c)),
        ca = mid.get(splitKey(c, a));
      if (ab !== undefined && bc !== undefined && ca !== undefined) {
        next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
        return;
      }
      for (let i = 0; i < 3; i++) {
        const a = f[i],
          b = f[(i + 1) % 3],
          c = f[(i + 2) % 3],
          m = mid.get(splitKey(a, b));
        if (m !== undefined) {
          split([a, m, c]);
          split([m, b, c]);
          return;
        }
      }
      next.push(f);
    }
    for (const f of faces) {
      if (marked[f[0]] + marked[f[1]] + marked[f[2]] >= 2) split(f);
      else next.push(f);
      if (next.length > 100000)
        throw Error("Increase detail size to stay below 100,000 triangles.");
    }
    faces = next;
  }
  const vertProperties = new Float32Array(points.length * 3),
    triVerts = new Uint32Array(faces.length * 3);
  for (let i = 0; i < points.length; i++)
    points[i].toArray(vertProperties, i * 3);
  for (let i = 0; i < faces.length; i++) triVerts.set(faces[i], i * 3);
  return { vertProperties, triVerts };
}
