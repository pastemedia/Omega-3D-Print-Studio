import { mesh } from "./model.mjs";
import { orientation, center } from "./pose.mjs";
import { measures } from "./stl.mjs";

// Owned only by the viewport. Analysis and export get independent geometry.
// Mesh edits replace the solid or its arrays, while pose edits mutate fields.
const geometryKeys = [
  "kind",
  "w",
  "d",
  "h",
  "twist",
  "bore",
  "pcd",
  "bolt",
  "holes",
  "radius",
  "inset",
  "vertices",
  "faces",
  "packed",
];
export function viewportCache() {
  let previous = new Map();
  const stats = new WeakMap();
  function update(parts) {
    const next = new Map();
    const objects = parts.map((p) => {
      const prior = previous.get(p);
      const signature = geometryKeys.map((k) => p[k]);
      let obj;
      if (prior && signature.every((v, i) => v === prior.signature[i])) {
        obj = prior.obj;
        previous.delete(p);
        obj.position.copy(center(p));
        obj.quaternion.copy(orientation(p));
        obj.updateMatrixWorld();
        obj.material.color.set(p.color);
        obj.material.emissive.set(0);
        obj.material.visible = true;
      } else obj = mesh(p);
      next.set(p, { signature, obj });
      return obj;
    });
    for (const { obj } of previous.values()) {
      obj.geometry.dispose();
      obj.material.dispose();
    }
    previous = next;
    return objects;
  }
  function metrics(g) {
    if (!stats.has(g)) stats.set(g, measures(g));
    return stats.get(g);
  }
  return { update, metrics };
}
