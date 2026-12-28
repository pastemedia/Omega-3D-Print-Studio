import { BufferAttribute, Vector3 } from "three";

// Viewport geometry is immutable between mesh edits. Keep the fields in
// object space so they remain valid across rigid placement changes.
export function brushSurface(g) {
  if (g.hasAttribute("omegaNormal") && g.hasAttribute("omegaMeanDelta")) return;
  const p = g.getAttribute("position"),
    index = g.getIndex();
  const weld = new Map(),
    rows = new Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    // Split face corners and UV seams must receive a common displacement.
    const key =
      Math.round(x * 1e5) +
      "," +
      Math.round(y * 1e5) +
      "," +
      Math.round(z * 1e5);
    let row = weld.get(key);
    if (!row) {
      row = {
        point: new Vector3(x, y, z),
        normal: new Vector3(),
        delta: new Vector3(),
        count: 0,
      };
      weld.set(key, row);
    }
    rows[i] = row;
  }
  const ab = new Vector3(),
    ac = new Vector3();
  const at = (i) => rows[index ? index.getX(i) : i];
  function accumulate(a, b) {
    a.normal.add(ab);
    a.delta.add(b.point);
    a.count++;
  }
  const count = index ? index.count : p.count;
  for (let i = 0; i < count; i += 3) {
    const a = at(i),
      b = at(i + 1),
      c = at(i + 2);
    if (a === b || b === c || a === c) continue;
    ab.subVectors(b.point, a.point).cross(ac.subVectors(c.point, a.point));
    if (!ab.lengthSq()) continue;
    accumulate(a, b);
    accumulate(b, c);
    accumulate(c, a);
  }
  for (const row of weld.values()) {
    row.normal.normalize();
    if (row.count) row.delta.divideScalar(row.count).sub(row.point);
  }
  const normals = new Float32Array(3 * p.count),
    delta = new Float32Array(3 * p.count);
  for (let i = 0; i < p.count; i++) {
    rows[i].normal.toArray(normals, 3 * i);
    rows[i].delta.toArray(delta, 3 * i);
  }
  g.setAttribute("omegaNormal", new BufferAttribute(normals, 3));
  g.setAttribute("omegaMeanDelta", new BufferAttribute(delta, 3));
}
