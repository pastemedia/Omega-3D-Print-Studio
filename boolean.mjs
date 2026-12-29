import { mesh, part, valid } from "./model.mjs";
import { Vector3, Box3 } from "three";
export function combine(kernel, left, right, op) {
  if (!["add", "subtract", "intersect"].includes(op))
    throw Error("Unknown solid operation");
  const owned = [];
  function solid(o) {
    const obj = mesh(o),
      g = obj.geometry.applyMatrix4(obj.matrixWorld);
    const data = new kernel.Mesh({
      numProp: 3,
      vertProperties: g.attributes.position.array,
      triVerts: g.index
        ? new Uint32Array(g.index.array)
        : Uint32Array.from(
            { length: g.attributes.position.count },
            (_, i) => i,
          ),
    });
    const m = new kernel.Manifold(data.merge());
    owned.push(m);
    return m;
  }
  try {
    const a = solid(left),
      b = solid(right),
      result = a[op](b);
    owned.push(result);
    if (result.isEmpty() || result.volume() < 1e-6)
      throw Error(
        "Operation leaves no solid. Check the overlap and operand order.",
      );
    const { vertProperties, triVerts } = result.getMesh();
    const bounds = new Box3().setFromArray(vertProperties);
    const center = bounds.getCenter(new Vector3()),
      size = bounds.getSize(new Vector3());
    const round = (n) => Math.round(n * 1000) / 1000 || 0;
    const out = {
      ...part("Solid"),
      color: left.color,
      x: round(center.x),
      y: round(center.y),
      z: round(bounds.min.z),
      w: round(size.x),
      d: round(size.y),
      h: round(size.z),
      vertices: Array.from(vertProperties),
      faces: Array.from(triVerts),
    };
    if (!valid({ version: 1, bed: "Prusa MK4S", parts: [out] }))
      throw Error("Result exceeds the supported size or mesh limits.");
    return out;
  } finally {
    for (const item of owned) item.delete();
  }
}
