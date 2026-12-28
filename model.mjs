import { catalog } from "./catalog.mjs";
import { finishOK } from "./finish.mjs";
import { slaMachines } from "./sla.mjs";
import { unpack } from "./dense.mjs";
import { orientation } from "./pose.mjs";
import { assembliesOK, featureOK } from "./design.mjs";
import * as T from "three";
export const builtInBeds = {
  "Prusa MK4S": [250, 210, 220, "FDM"],
  "Prusa MK4S MMU3": [250, 210, 220, "FDM"],
  "Prusa XL 2T": [360, 360, 360, "FDM"],
  "Prusa XL 5T": [360, 360, 360, "FDM"],
  "Ender-3 V3 SE": [220, 220, 250, "FDM"],
  "Kobra S1": [250, 250, 250, "FDM"],
  "Mars 5 Ultra": [153, 77, 165, "Resin"],
  "Saturn 4 Ultra 16K": [211, 118, 220, "Resin"],
  ...Object.fromEntries(
    Object.entries(slaMachines).map(([name, s]) => [name, s.bed]),
  ),
};
export const beds = {
  ...builtInBeds,
  ...Object.fromEntries(Array.from(catalog, ([id, p]) => [id, p.bed])),
};
export const shapes = [
  "Vase",
  "Box",
  "Cylinder",
  "Sphere",
  "Cone",
  "Ring",
  "Plate",
  "Bushing",
  "Flange",
];
export function part(kind) {
  return {
    kind,
    x: 0,
    y: 0,
    z: 0,
    w: kind === "Vase" ? 84 : 36,
    d: kind === "Vase" ? 84 : 36,
    h: kind === "Vase" ? 112 : 36,
    ...(kind === "Flange"
      ? { w: 60, d: 60, h: 6, bore: 12, pcd: 30, bolt: 4, holes: 6 }
      : kind === "Plate"
        ? { w: 70, d: 45, h: 5, bore: 4, inset: 7, radius: 4 }
        : kind === "Bushing"
          ? { bore: 14, h: 20 }
          : {}),
    angle: 0,
    twist: 75,
    color: "#47cdb6",
  };
}
export function valid(p) {
  return (
    p?.version === 1 &&
    typeof p.bed === "string" &&
    Object.hasOwn(beds, p.bed) &&
    Array.isArray(p.parts) &&
    p.parts.length <= 50 &&
    p.parts.reduce((n, o) => n + (o?.packed?.tri?.length || 0), 0) <=
      32000000 &&
    assembliesOK(p.parts) &&
    p.parts.every(
      (o) =>
        o &&
        typeof o.color === "string" &&
        finishOK(o.finish) &&
        (shapes.includes(o.kind) || validSolid(o)) &&
        fits(o) &&
        featureOK(o) &&
        /^#[0-9a-f]{6}$/i.test(o.color) &&
        ["w", "d", "h", "x", "y", "z", "angle", "twist"].every(
          (k) =>
            Number.isFinite(o[k]) &&
            Math.abs(o[k]) <= 1000 &&
            (!["w", "d", "h"].includes(k) || o[k] >= 1),
        ),
    )
  );
}
function vase(twist) {
  const vertices = [],
    indices = [],
    n = 160,
    m = 48;
  function loop(r, z, t, flute) {
    const start = vertices.length / 3;
    for (let i = 0; i < n; i++) {
      const a = (i * 2 * Math.PI) / n,
        R = r + flute * Math.cos(16 * (a - (t * twist * Math.PI) / 180));
      vertices.push(R * Math.cos(a), R * Math.sin(a), z);
      if (start) {
        const j = start + i,
          k = start + ((i + 1) % n);
        indices.push(j - n, k - n, k, j - n, k, j);
      }
    }
  }
  function row(i, inside) {
    const t = i / m;
    loop(
      0.36 +
        0.103 * Math.sin(2 * Math.PI * t) +
        0.05 * t -
        (inside ? 0.034 : 0),
      t,
      t,
      0.025,
    );
  }
  for (let i = 0; i <= m; i++) row(i, false);
  for (let i = m; i >= 1; i--) row(i, true);
  const end = vertices.length / 3;
  vertices.push(0, 0, 0, 0, 0, 1 / m);
  for (let i = 0; i < n; i++) {
    const k = (i + 1) % n;
    indices.push(end, k, i, end + 1, end - n + i, end - n + k);
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}
export function mesh(o) {
  const g = {
    Solid: () => {
      const g = new T.BufferGeometry();
      if (o.packed) {
        const { vertices, faces } = unpack(o.packed);
        g.setAttribute("position", new T.BufferAttribute(vertices.slice(), 3));
        g.setIndex(new T.BufferAttribute(faces, 1));
        g.computeVertexNormals();
        return g;
      }
      g.setAttribute("position", new T.Float32BufferAttribute(o.vertices, 3));
      g.setIndex(o.faces);
      const flat = g.toNonIndexed();
      flat.computeVertexNormals();
      return flat;
    },
    Flange: () => extrude(o),
    Plate: () => extrude(o),
    Bushing: () => extrude(o),
    Box: () => new T.BoxGeometry(),
    Cylinder: () =>
      new T.CylinderGeometry(0.5, 0.5, 1, 80).rotateX(Math.PI / 2),
    Sphere: () => new T.SphereGeometry(0.5, 64, 32),
    Cone: () => new T.ConeGeometry(0.5, 1, 80).rotateX(Math.PI / 2),
    Ring: () => new T.TorusGeometry(0.36, 0.14, 32, 80),
    Vase: () => vase(o.twist),
  }[o.kind]();
  g.center();
  const s = g.boundingBox.getSize(new T.Vector3());
  g.scale(o.w / s.x, o.d / s.y, o.h / s.z);
  const obj = new T.Mesh(
    g,
    new T.MeshStandardMaterial({ color: o.color, roughness: 0.48 }),
  );
  obj.position.set(o.x, o.y, o.z + o.h / 2);
  obj.quaternion.copy(orientation(o));
  obj.updateMatrixWorld();
  return obj;
}
export function check(objects, [w, d, h]) {
  const boxes = objects.map((o) => new T.Box3().setFromObject(o, true));
  if (!boxes.length) return "Empty plate";
  if (
    boxes.some(
      ({ min: a, max: b }) =>
        a.x < -w / 2 - 0.001 ||
        b.x > w / 2 + 0.001 ||
        a.y < -d / 2 - 0.001 ||
        b.y > d / 2 + 0.001 ||
        a.z < -0.001 ||
        b.z > h + 0.001,
    )
  )
    return "Outside build volume";
  if (boxes.some((a, i) => boxes.slice(i + 1).some((b) => a.intersectsBox(b))))
    return "Check possible overlap";
  if (boxes.some((b) => b.min.z > 0.001)) return "Floating part";
  return "Within build volume";
}

function fits(o) {
  const min = Math.min(o.w, o.d);
  if (o.kind === "Flange")
    return (
      [o.bore, o.bolt, o.pcd].every((v) => Number.isFinite(v) && v >= 0.2) &&
      Number.isInteger(o.holes) &&
      o.holes >= 2 &&
      o.holes <= 24 &&
      o.pcd + o.bolt < min &&
      o.pcd > o.bore + o.bolt &&
      o.pcd * Math.sin(Math.PI / o.holes) > o.bolt
    );
  if (o.kind !== "Plate" && o.kind !== "Bushing") return true;
  if (!Number.isFinite(o.bore) || o.bore < 0.2 || o.bore >= min) return false;
  return (
    o.kind === "Bushing" ||
    (Number.isFinite(o.radius) &&
      Number.isFinite(o.inset) &&
      o.radius >= 0 &&
      o.radius <= o.inset &&
      o.inset > o.bore / 2 &&
      2 * o.inset + o.bore < min)
  );
}
function extrude(o) {
  const shape = new T.Shape(),
    a = o.w / 2,
    b = o.d / 2,
    r = o.radius;
  function drill(x, y, diameter = o.bore) {
    const path = new T.Path();
    path.absarc(x, y, diameter / 2, 0, Math.PI * 2, true);
    shape.holes.push(path);
  }
  if (o.kind === "Bushing" || o.kind === "Flange") {
    shape.absellipse(0, 0, a, b, 0, Math.PI * 2, false, 0);
    drill(0, 0);
    if (o.kind === "Flange")
      for (let i = 0; i < o.holes; i++) {
        const angle = (2 * Math.PI * i) / o.holes;
        drill(
          (o.pcd / 2) * Math.cos(angle),
          (o.pcd / 2) * Math.sin(angle),
          o.bolt,
        );
      }
  } else {
    shape.moveTo(-a + r, -b);
    shape.lineTo(a - r, -b);
    if (r) shape.absarc(a - r, -b + r, r, -Math.PI / 2, 0, false);
    shape.lineTo(a, b - r);
    if (r) shape.absarc(a - r, b - r, r, 0, Math.PI / 2, false);
    shape.lineTo(-a + r, b);
    if (r) shape.absarc(-a + r, b - r, r, Math.PI / 2, Math.PI, false);
    shape.lineTo(-a, -b + r);
    if (r) shape.absarc(-a + r, -b + r, r, Math.PI, 1.5 * Math.PI, false);
    for (const i of [-1, 1])
      for (const j of [-1, 1]) drill(i * (a - o.inset), j * (b - o.inset));
  }
  return new T.ExtrudeGeometry(shape, {
    depth: o.h,
    curveSegments: 32,
    bevelEnabled: false,
  });
}
function validSolid({ kind, vertices: v, faces: f, packed }) {
  if (packed) {
    try {
      return kind === "Solid" && !v && !f && !!unpack(packed);
    } catch {
      return false;
    }
  }
  if (
    kind !== "Solid" ||
    !Array.isArray(v) ||
    !Array.isArray(f) ||
    v.length < 12 ||
    f.length < 12 ||
    v.length % 3 ||
    f.length % 3 ||
    v.length > 150000 ||
    f.length > 300000
  )
    return false;
  if (
    !v.every((x) => Number.isFinite(x) && Math.abs(x) <= 3000) ||
    !f.every((i) => Number.isInteger(i) && i >= 0 && i < v.length / 3)
  )
    return false;
  const size = new T.Box3().setFromArray(v).getSize(new T.Vector3());
  return Math.min(size.x, size.y, size.z) > 0.0001;
}
