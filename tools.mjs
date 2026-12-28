import { remesh } from "./voxel.mjs";
import { refineLocal } from "./topology.mjs";
import { mesh, part, valid } from "./model.mjs";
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
        pressure: s.pressure ?? 1,
        p: new Vector3(...s.point),
        n: new Vector3(...s.normal).normalize(),
      }),
    );
    if (options.mirror)
      for (const { p, n, pressure } of samples.slice())
        samples.push({
          pressure,
          p: p.clone().setX(2 * o.x - p.x),
          n: n.clone().setX(-n.x),
        });
    if (o.packed && samples.length)
      throw Error("Remesh or simplify this dense body before sculpting.");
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
    if (action === "Remesh")
      result = own(remesh(kernel, source, options.spacing));
    else if (action === "hollow") {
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
      const { radius, strength } = options;
      if (
        !(radius >= 0.5 && radius <= 100 && strength >= 0.01 && strength <= 10)
      )
        throw Error("Radius must be 0.5–100 mm and strength 0.01–10.");
      if (!samples.length) throw Error("Start a stroke on the surface.");
      if (
        samples.some(
          ({ pressure }) =>
            !Number.isFinite(pressure) || pressure < 0 || pressure > 1,
        )
      )
        throw Error("Invalid pen pressure.");
      const neighbours = new Map(),
        normals = new Map();
      const byNormal = action === "Inflate" || action === "Deflate";
      const cells = new Map();
      const cell = (p) => [
        Math.floor(p.x / radius),
        Math.floor(p.y / radius),
        Math.floor(p.z / radius),
      ];
      // A radius-sized cell can only be touched from the adjacent 27 cells.
      for (const sample of samples) {
        const [a, b, c] = cell(sample.p);
        for (let x = a - 1; x <= a + 1; x++)
          for (let y = b - 1; y <= b + 1; y++)
            for (let z = c - 1; z <= c + 1; z++) {
              const id = x + "," + y + "," + z;
              if (!cells.has(id)) cells.set(id, []);
              cells.get(id).push(sample);
            }
      }
      const key = (v) => v.map((n) => n.toFixed(5)).join(",");
      const needNormals = byNormal || options.frontOnly;
      const smooth = action === "Smooth";
      if (needNormals || smooth) {
        const { vertProperties: p, triVerts: ids } = source.getMesh();
        // Include every vertex sharing a rounded key at the brush boundary.
        const bounds = new Box3()
          .setFromPoints(samples.map((s) => s.p))
          .expandByScalar(radius + 0.00002);
        const refs = new Array(p.length / 3);
        const a = new Vector3(),
          b = new Vector3(),
          c = new Vector3();
        for (let i = 0; i < refs.length; i++) {
          a.fromArray(p, 3 * i);
          if (!bounds.containsPoint(a)) continue;
          const id = key(a.toArray());
          if (needNormals && !normals.has(id)) normals.set(id, new Vector3());
          if (smooth && !neighbours.has(id))
            neighbours.set(id, { sum: new Vector3(), count: 0 });
          refs[i] = { normal: normals.get(id), ring: neighbours.get(id) };
        }
        function add(ref, next, normal) {
          if (!ref) return;
          if (needNormals) ref.normal.add(normal);
          if (smooth) {
            ref.ring.sum.add(next);
            ref.ring.count++;
          }
        }
        const ab = new Vector3(),
          ac = new Vector3();
        for (let i = 0; i < ids.length; i += 3) {
          const u = ids[i],
            v = ids[i + 1],
            w = ids[i + 2];
          if (!refs[u] && !refs[v] && !refs[w]) continue;
          a.fromArray(p, 3 * u);
          b.fromArray(p, 3 * v);
          c.fromArray(p, 3 * w);
          if (needNormals) ab.subVectors(b, a).cross(ac.subVectors(c, a));
          add(refs[u], b, ab);
          add(refs[v], c, ab);
          add(refs[w], a, ab);
        }
        for (const normal of normals.values()) normal.normalize();
        for (const ring of neighbours.values())
          if (ring.count) ring.sum.divideScalar(ring.count);
      }
      let moved = false;
      result = own(
        source.warp((v) => {
          const p = new Vector3(...v);
          const nearby =
            samples.length > 8 ? cells.get(cell(p).join(",")) : samples;
          if (!nearby) return;
          const {
            p: focus,
            n: direction,
            pressure,
          } = nearby.reduce((a, b) =>
            p.distanceToSquared(a.p) <= p.distanceToSquared(b.p) ? a : b,
          );
          const t = Math.max(0, 1 - p.distanceTo(focus) / radius);
          if (!t || !pressure) return;
          const normal = normals.size ? normals.get(key(v)) : null;
          if (options.frontOnly && (!normal || normal.dot(direction) <= 0))
            return;
          const f =
            (options.falloff === "Linear"
              ? t
              : options.falloff === "Sharp"
                ? t * t
                : t * t * (3 - 2 * t)) *
            strength *
            pressure;
          const dest = p.clone();
          if (byNormal) {
            if (!normal) return;
            dest.addScaledVector(normal, action === "Inflate" ? f : -f);
          } else if (action === "Smooth") {
            const ring = neighbours.get(key(v));
            if (!ring?.count) return;
            dest.lerp(ring.sum, Math.min(0.8, f));
          } else if (action === "Flatten")
            dest.addScaledVector(
              direction,
              focus.clone().sub(p).dot(direction) * Math.min(1, f),
            );
          else if (action === "Crease")
            dest
              .lerp(focus, Math.min(0.6, f * 0.25))
              .addScaledVector(direction, (-f * f) / (strength * pressure));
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
    // A warp originates from a validated Manifold. Retain its topology
    // instead of expanding and repairing the same triangles on every frame.
    const indexed =
      samples.length > 0 && data.numProp === 3 && !data.mergeFromVert?.length;
    const points = indexed
      ? data.vertProperties
      : new Float32Array(data.triVerts.length * 3);
    if (!indexed)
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
    let solid;
    if (indexed) {
      const size = box.getSize(new Vector3());
      if (!(result.volume() > 0))
        throw Error("Stroke would invert or collapse the solid.");
      for (let i = 0; i < points.length; i += 3) {
        points[i] -= (box.min.x + box.max.x) / 2;
        points[i + 1] -= (box.min.y + box.max.y) / 2;
        points[i + 2] -= (box.min.z + box.max.z) / 2;
      }
      const a = new Vector3(),
        b = new Vector3(),
        c = new Vector3();
      for (let i = 0; i < data.triVerts.length; i += 3) {
        a.fromArray(points, 3 * data.triVerts[i]);
        b.fromArray(points, 3 * data.triVerts[i + 1]).sub(a);
        c.fromArray(points, 3 * data.triVerts[i + 2]).sub(a);
        if (!(b.cross(c).lengthSq() > 1e-18))
          throw Error("Stroke collapsed a face. Reduce strength.");
      }
      solid = {
        ...part("Solid"),
        w: size.x,
        d: size.y,
        h: size.z,
        vertices: Array.from(points),
        faces: Array.from(data.triVerts),
      };
      if (!valid({ version: 1, bed: "Prusa MK4S", parts: [solid] }))
        throw Error("Stroke exceeds geometry limits.");
    } else solid = fromTriangles(kernel, points);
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
