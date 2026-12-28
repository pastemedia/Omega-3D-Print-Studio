import { Vector3 } from "three";
import { worldSolid } from "./boolean.mjs";
import { partBounds } from "./overlap-guard.mjs";

const convex = new Set(["Box", "Cylinder", "Sphere", "Cone"]);
const tolerance = 1e-6;

function solidVolume(s) {
  if (s.status() !== "NoError") throw Error("Invalid swept geometry.");
  const v = s.volume();
  if (!Number.isFinite(v) || v < -tolerance)
    throw Error("Unreliable swept volume.");
  return v;
}
function intersects(a, b) {
  const shared = a.intersect(b);
  try {
    return solidVolume(shared) > tolerance;
  } finally {
    shared.delete();
  }
}
// A convex solid swept along a segment is the hull of its two endpoints.
// Reverse the relative motion if the other part is convex to preserve holes.
function envelope(k, a, b, d) {
  const end = a.translate(d);
  try {
    const sweep = k.Manifold.hull([a, end]);
    try {
      if (!(solidVolume(sweep) > 0)) throw Error("Empty translation envelope.");
      return intersects(sweep, b);
    } finally {
      sweep.delete();
    }
  } finally {
    end.delete();
  }
}

// When both bodies are concave, an envelope hit alone is inconclusive.
// Each translated boundary triangle traces a prism. A prism intersecting
// the other solid proves a crossing. Limit expensive Boolean operations.
function boundarySweep(k, a, b, d, budget) {
  const { vertProperties: v, triVerts: t, numProp: n } = a.getMesh();
  const { min, max } = b.boundingBox();
  const direction = new Vector3(...d);
  const points = [new Vector3(), new Vector3(), new Vector3()];
  const u = new Vector3(),
    w = new Vector3();
  for (let i = 0; i < t.length; i += 3) {
    for (let j = 0; j < 3; j++) points[j].fromArray(v, n * t[i + j]);
    const [p, q, r] = points;
    if (
      ["x", "y", "z"].some(
        (key, j) =>
          Math.max(p[key], q[key], r[key]) + Math.max(0, d[j]) < min[j] ||
          Math.min(p[key], q[key], r[key]) + Math.min(0, d[j]) > max[j],
      )
    )
      continue;
    if (
      Math.abs(u.subVectors(q, p).cross(w.subVectors(r, p)).dot(direction)) <=
      2 * tolerance
    )
      continue;
    if (--budget.left < 0) return "Possible crossing · geometry limit";
    const prism = k.Manifold.hull([
      ...points.map((x) => x.toArray()),
      ...points.map((x) => x.clone().add(direction).toArray()),
    ]);
    try {
      if (!(solidVolume(prism) > 0))
        return "Possible crossing · unresolved face";
      if (intersects(prism, b)) return "Path crosses material";
    } finally {
      prism.delete();
    }
  }
}

export function translationHits(kernel, before, after) {
  if (before.length !== after.length || before.length > 50)
    throw Error("Unexpected part count.");
  const deltas = before.map((p, i) => {
    const q = after[i];
    if (
      ["kind", "w", "d", "h", "angle", "pitch", "roll"].some(
        (key) => (p[key] ?? 0) !== (q[key] ?? 0),
      )
    )
      throw Error("Straight travel requires unchanged shape and orientation.");
    const d = new Vector3(q.x - p.x, q.y - p.y, q.z - p.z);
    if (!Number.isFinite(d.lengthSq())) throw Error("Invalid movement.");
    return d;
  });
  const boxes = partBounds(before);
  const cache = new Map(),
    hits = [],
    budget = { left: 3000 };
  function get(i) {
    if (!cache.has(i)) {
      const s = worldSolid(kernel, before[i]);
      cache.set(i, s);
      if (!(solidVolume(s) > 0))
        throw Error("Expected closed solids for travel review.");
    }
    return cache.get(i);
  }
  try {
    for (let a = 0; a < before.length; a++)
      for (let b = a + 1; b < before.length; b++) {
        const delta = deltas[a].clone().sub(deltas[b]);
        if (delta.lengthSq() < 1e-18) continue;
        const bounds = boxes[a].clone().translate(delta).union(boxes[a]);
        if (!bounds.intersectsBox(boxes[b])) continue;
        let x = get(a),
          y = get(b),
          simple = convex.has(before[a].kind);
        if (
          !simple &&
          (convex.has(before[b].kind) || x.numTri() > y.numTri())
        ) {
          [x, y] = [y, x];
          delta.negate();
          simple = convex.has(before[b].kind);
        }
        const d = delta.toArray();
        if (!envelope(kernel, x, y, d)) continue;
        let path;
        if (intersects(x, y)) path = "Already overlapping at start";
        else if (simple) path = "Path crosses material";
        else if (envelope(kernel, y, x, delta.negate().toArray()))
          path = boundarySweep(kernel, x, y, d, budget);
        if (path) hits.push({ a, b, path });
      }
    return hits;
  } finally {
    for (const body of cache.values()) body.delete();
  }
}
