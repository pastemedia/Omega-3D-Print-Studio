import { refineLocal } from "./topology.mjs";
import { mesh } from "./model.mjs";
import { fromTriangles } from "./stl.mjs";
import { Vector3, Box3 } from "three";

export function changeShape(kernel, o, action, options = {}) {
  const owned = [];
  function own(s) {
    owned.push(s);
    return s;
  }
  try {
    const m = mesh(o),
      g = m.geometry.applyMatrix4(m.matrixWorld);
    const samples = (options.samples || (options.point ? [options] : [])).map(
      (s) => ({
        p: new Vector3(...s.point),
        n: new Vector3(...s.normal).normalize(),
      }),
    );
    if (options.mirror)
      for (const { p, n } of samples.slice())
        samples.push({
          p: p.clone().setX(2 * o.x - p.x),
          n: n.clone().setX(-n.x),
        });
    const raw = new kernel.Mesh({
      numProp: 3,
      ...(options.dynamic
        ? refineLocal(
            g,
            samples.map((s) => s.p),
            options.radius,
            options.detail,
          )
        : {
            vertProperties: g.attributes.position.array,
            triVerts: g.index
              ? new Uint32Array(g.index.array)
              : Uint32Array.from(
                  { length: g.attributes.position.count },
                  (_, i) => i,
                ),
          }),
    });
    const source = own(new kernel.Manifold(raw.merge()));
    let result;
    if (action === "hollow") {
      const { wall, drain } = options;
      if (
        !Number.isFinite(wall) ||
        wall < 0.2 ||
        wall * 2 >= Math.min(o.w, o.d, o.h) ||
        !Number.isFinite(drain) ||
        drain < 0 ||
        drain >= Math.min(o.w, o.d) - wall * 2
      )
        throw Error(
          "Check wall thickness and drain diameter against the part dimensions.",
        );
      const ball = own(kernel.Manifold.sphere(wall, 12));
      const inside = own(source.minkowskiDifference(ball));
      if (inside.isEmpty())
        throw Error("No cavity fits at this wall thickness.");
      result = own(source.subtract(inside));
      if (drain > 0) {
        const cutter = own(
          kernel.Manifold.cylinder(o.h / 2 + 1, drain / 2, drain / 2, 32),
        );
        const tool = own(cutter.translate([o.x, o.y, o.z - 1]));
        const overlap = own(inside.intersect(tool));
        if (overlap.isEmpty())
          throw Error(
            "Central drain misses the cavity. Use Boolean subtraction to place a custom hole.",
          );
        const cut = own(result.subtract(tool));
        if (cut.volume() >= result.volume() - 1e-6)
          throw Error("No material at the drain location.");
        result = cut;
      }
    } else if (action === "Hull") result = own(source.hull());
    else if (action === "Simplify") {
      if (!(options.tolerance > 0 && options.tolerance <= 5))
        throw Error("Use a tolerance above 0 and up to 5 mm.");
      result = own(source.simplify(options.tolerance));
    } else if (action === "refine") {
      if (source.numTri() > 25000)
        throw Error("Subdivision would exceed 100,000 faces.");
      result = own(source.refine(2));
    } else {
      const { radius, strength, point, normal } = options;
      if (
        !(radius >= 0.5 && radius <= 100 && strength >= 0.01 && strength <= 10)
      )
        throw Error("Radius must be 0.5–100 mm and strength 0.01–10.");
      const neighbours = new Map();
      const key = (v) => v.map((n) => n.toFixed(5)).join(",");
      if (action === "Smooth") {
        const data = source.getMesh(),
          p = data.vertProperties,
          ids = data.triVerts;
        for (let j = 0; j < ids.length; j++) {
          const a = ids[j] * 3,
            b = ids[j % 3 === 2 ? j - 2 : j + 1] * 3;
          const id = key(Array.from(p.subarray(a, a + 3)));
          if (!neighbours.has(id)) neighbours.set(id, []);
          neighbours.get(id).push(new Vector3().fromArray(p, b));
        }
      }
      let moved = false;
      result = own(
        source.warp((v) => {
          const p = new Vector3(...v);
          const { p: focus, n: direction } = samples.reduce((a, b) =>
            p.distanceToSquared(a.p) <= p.distanceToSquared(b.p) ? a : b,
          );
          const t = Math.max(0, 1 - p.distanceTo(focus) / radius);
          if (!t) return;
          const f = t * t * (3 - 2 * t) * strength;
          const dest = p.clone();
          if (action === "Smooth") {
            const ring = neighbours.get(key(v));
            if (!ring) return;
            const mean = ring
              .reduce((sum, q) => sum.add(q), new Vector3())
              .divideScalar(ring.length);
            dest.lerp(mean, Math.min(0.8, f));
          } else if (action === "Flatten")
            dest.addScaledVector(
              direction,
              focus.clone().sub(p).dot(direction) * Math.min(1, f),
            );
          else if (action === "Crease")
            dest
              .lerp(focus, Math.min(0.6, f * 0.25))
              .addScaledVector(direction, (-f * f) / strength);
          else if (action === "Pinch")
            dest.lerp(focus, Math.min(0.7, f * 0.25));
          else dest.addScaledVector(direction, action === "Carve" ? -f : f);
          if (dest.distanceTo(p) > 1e-6) moved = true;
          v[0] = dest.x;
          v[1] = dest.y;
          v[2] = dest.z;
        }),
      );
      result.volume();
      if (!moved)
        throw Error(
          "No vertices moved. Subdivide the mesh or increase the radius.",
        );
    }
    const data = result.getMesh();
    if (!data.triVerts.length || data.triVerts.length > 300000)
      throw Error("Result empty or too complex.");
    const points = new Float32Array(data.triVerts.length * 3);
    data.triVerts.forEach((id, i) =>
      points.set(data.vertProperties.subarray(id * 3, id * 3 + 3), 3 * i),
    );
    // Keep the local axes of rotated mates after a world-space edit.
    const local = o.group || o.family || o.roll || o.pitch;
    if (local) {
      const inv = m.quaternion.clone().invert(),
        v = new Vector3();
      for (let i = 0; i < points.length; i += 3)
        v.fromArray(points, i).applyQuaternion(inv).toArray(points, i);
    }
    const box = new Box3().setFromArray(points),
      center = box.getCenter(new Vector3());
    if (local) center.applyQuaternion(m.quaternion);
    const solid = fromTriangles(kernel, points);
    return {
      ...solid,
      angle: local ? o.angle : 0,
      roll: o.roll,
      pitch: o.pitch,
      x: center.x,
      y: center.y,
      z:
        o.roll || o.pitch
          ? center.z - solid.h / 2
          : Math.abs(o.z) < 0.001
            ? 0
            : box.min.z,
      color: o.color,
    };
  } finally {
    for (const s of owned.reverse()) s.delete();
  }
}
