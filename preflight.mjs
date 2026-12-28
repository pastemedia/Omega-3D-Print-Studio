import { Vector3 } from "three";
import { worldSolid } from "./boolean.mjs";

// Label connected surfaces independently. A sealed inner surface is wound
// inwards and contributes negative signed volume to the enclosing solid.
export function inspectBody(kernel, part) {
  if (part.packed)
    throw Error("Simplify or remesh the dense body before checking walls.");
  const solid = worldSolid(kernel, part);
  try {
    if (solid.isEmpty() || solid.volume() <= 0)
      throw Error("Expected a closed, outward-oriented body.");
    const { vertProperties: v, triVerts: f } = solid.getMesh();
    const count = f.length / 3;
    if (count > 100000) throw Error("Simplify to 100,000 triangles or fewer.");
    const parent = Uint32Array.from({ length: v.length / 3 }, (_, i) => i);
    function root(i) {
      while (i !== parent[i]) {
        parent[i] = parent[parent[i]];
        i = parent[i];
      }
      return i;
    }
    for (let i = 0; i < f.length; i += 3) {
      const r = root(f[i]);
      parent[root(f[i + 1])] = r;
      parent[root(f[i + 2])] = r;
    }
    const surfaces = new Map();
    const positions = new Float32Array(f.length * 3),
      slope = new Float32Array(count),
      thickness = new Float32Array(count).fill(-1),
      areas = new Float64Array(count);
    const a = new Vector3(),
      b = new Vector3(),
      c = new Vector3(),
      n = new Vector3(),
      edge = new Vector3();
    const read = (i) => {
      a.fromArray(v, f[i * 3] * 3);
      b.fromArray(v, f[i * 3 + 1] * 3);
      c.fromArray(v, f[i * 3 + 2] * 3);
      n.subVectors(b, a).cross(edge.subVectors(c, a));
    };
    let total = 0;
    for (let i = 0; i < count; i++) {
      read(i);
      const id = root(f[i * 3]);
      if (!surfaces.has(id)) surfaces.set(id, { volume: 0, minZ: Infinity });
      const shell = surfaces.get(id);
      shell.volume += a.dot(n) / 6;
      shell.minZ = Math.min(shell.minZ, a.z, b.z, c.z);
      areas[i] = n.length() / 2;
      total += areas[i];
      slope[i] = Math.max(a.z, b.z, c.z) <= 0.001 ? 0 : -n.normalize().z;
      a.toArray(positions, 9 * i);
      b.toArray(positions, 9 * i + 3);
      c.toArray(positions, 9 * i + 6);
    }
    if (!(total > 0)) throw Error("No measurable surface.");
    const shells = [...surfaces.values()];
    const cavities = shells.filter((s) => s.volume < -1e-6).length;
    const floating = shells.filter(
      (s) => s.volume > 1e-6 && s.minZ > 0.001,
    ).length;
    const start = new Vector3(),
      end = new Vector3(),
      point = new Vector3();
    const samples = [];
    function probe(i, u, w) {
      read(i);
      if (!areas[i]) return;
      n.normalize();
      point
        .copy(a)
        .multiplyScalar(1 - u - w)
        .addScaledVector(b, u)
        .addScaledVector(c, w);
      start.copy(point).addScaledVector(n, -0.00001);
      end.copy(point).addScaledVector(n, -4000);
      const hit = solid.rayCast(start.toArray(), end.toArray())[0];
      if (hit?.crossing !== -1) return;
      const distance = end.fromArray(hit.position).distanceTo(point);
      if (!(distance > 0)) return;
      if (thickness[i] < 0 || distance < thickness[i]) thickness[i] = distance;
      samples.push([i, point.x, point.y, point.z, distance]);
    }
    // Cover small faces first when feasible. Also spread probes by area to
    // avoid missing the middle of a large face with a small recessed pocket.
    if (count <= 12000) for (let i = 0; i < count; i++) probe(i, 1 / 3, 1 / 3);
    const budget = count <= 12000 ? 4096 : 16384;
    let face = 0,
      sum = areas[0];
    for (let j = 0; j < budget; j++) {
      const target = (total * (j + 0.5)) / budget;
      while (face < count - 1 && sum < target) sum += areas[++face];
      const u = Math.sqrt(((j + 1) * 0.754877666) % 1),
        w = ((j + 1) * 0.569840296) % 1;
      probe(face, u * (1 - w), u * w);
    }
    return {
      positions,
      thickness,
      areas,
      slope,
      cavities,
      floating,
      samples,
      attempts: budget + (count <= 12000 ? count : 0),
    };
  } finally {
    solid.delete();
  }
}
export function summarize(data, wall, angle) {
  if (!(wall >= 0.05 && wall <= 50 && angle >= 1 && angle <= 89))
    throw Error("Use a wall limit of 0.05–50 mm and a slope of 1–89°.");
  const cutoff = Math.cos((angle * Math.PI) / 180);
  let min = Infinity,
    thin = 0,
    overhang = 0,
    unmeasured = 0;
  for (const row of data.samples) {
    min = Math.min(min, row[4]);
    if (row[4] < wall - 1e-5) thin++;
  }
  const flags = data.thickness.map((t, i) => {
    if (t < 0) unmeasured++;
    const risk = data.slope[i] > cutoff + 1e-7;
    if (risk) overhang += data.areas[i];
    return (risk ? 2 : 0) + (t >= 0 && t < wall - 1e-5 ? 1 : 0);
  });
  return { min, thin, overhang, unmeasured, flags };
}
export function wallCsv(data) {
  return [
    "triangle,x_mm,y_mm,z_mm,inward_distance_mm",
    ...data.samples.map((row) => row.join(",")),
  ].join("\n");
}
