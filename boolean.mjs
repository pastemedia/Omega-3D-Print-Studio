import { mesh, part, valid, packMesh } from "./model.mjs";
import { Vector3, Box3, CylinderGeometry } from "three";

const round = (n) => Math.round(n * 1000) / 1000 || 0;

function cloneOperand(o, depth = 0) {
  const copy = { ...o };
  if (copy.recipe && depth < 5) {
    copy.recipe = {
      op: copy.recipe.op,
      left: cloneOperand(copy.recipe.left, depth + 1),
      right: cloneOperand(copy.recipe.right, depth + 1),
    };
  } else {
    delete copy.recipe;
  }
  return copy;
}

function toManifold(kernel, owned, o) {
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
  g.dispose();
  obj.material.dispose();
  owned.push(m);
  return m;
}

function packResult(result, meta) {
  const { vertProperties, triVerts } = result.getMesh();
  const bounds = new Box3().setFromArray(vertProperties);
  const center = bounds.getCenter(new Vector3()),
    size = bounds.getSize(new Vector3());
  const out = {
    ...part("Solid"),
    ...(meta.name ? { name: meta.name } : {}),
    color: meta.color,
    x: round(center.x),
    y: round(center.y),
    z: round(bounds.min.z),
    w: round(size.x),
    d: round(size.y),
    h: round(size.z),
    mesh64: packMesh(vertProperties, triVerts),
    ...(meta.recipe ? { recipe: meta.recipe } : {}),
  };
  if (!valid({ version: 1, bed: "Prusa MK4S", parts: [out] }))
    throw Error("Result exceeds the supported size or mesh limits.");
  return out;
}

export function combine(kernel, left, right, op) {
  if (!["add", "subtract", "intersect"].includes(op))
    throw Error("Unknown solid operation");
  const owned = [];
  try {
    const a = toManifold(kernel, owned, left),
      b = toManifold(kernel, owned, right),
      result = a[op](b);
    owned.push(result);
    if (result.isEmpty() || result.volume() < 1e-6)
      throw Error(
        "Operation leaves no solid. Check the overlap and operand order.",
      );
    return packResult(result, {
      color: left.color,
      name: left.name,
      recipe: {
        op,
        left: cloneOperand(left),
        right: cloneOperand(right),
      },
    });
  } finally {
    for (const item of owned) item.delete();
  }
}

export function recombine(kernel, solid, patch = {}) {
  if (!solid?.recipe) throw Error("This solid has no editable Boolean history.");
  const nextOp = patch.op || solid.recipe.op;
  const nextLeft = patch.left
    ? { ...solid.recipe.left, ...patch.left }
    : structuredClone(solid.recipe.left);
  const nextRight = structuredClone(solid.recipe.right);
  if (patch.dx) nextRight.x = round((nextRight.x || 0) + patch.dx);
  if (patch.dy) nextRight.y = round((nextRight.y || 0) + patch.dy);
  if (patch.dz) nextRight.z = round((nextRight.z || 0) + patch.dz);
  const res = combine(kernel, nextLeft, nextRight, nextOp);
  if (solid.name) res.name = solid.name;
  res.color = solid.color;
  return res;
}

export function hollow(kernel, o, wallMm = 2, drainMm = 4) {
  if (!Number.isFinite(wallMm) || wallMm < 0.8 || wallMm > 20)
    throw Error("Wall thickness must be between 0.8 and 20 mm.");
  if (!Number.isFinite(drainMm) || drainMm < 0 || drainMm > 30)
    throw Error("Drain hole diameter must be between 0 and 30 mm.");
  const owned = [];
  try {
    const outer = toManifold(kernel, owned, o);
    const outerVol = outer.volume();
    const outerMesh = outer.getMesh();
    const bb = new Box3().setFromArray(outerMesh.vertProperties);
    const size = bb.getSize(new Vector3());
    const center = bb.getCenter(new Vector3());
    if (Math.min(size.x, size.y, size.z) <= wallMm * 2 + 0.5)
      throw Error("Part is too thin to hollow with a " + wallMm + " mm wall.");

    let shell = null;
    // Try smooth area-weighted vertex-normal inward offset first.
    try {
      const vp = outerMesh.vertProperties;
      const tv = outerMesh.triVerts;
      const normals = new Float32Array(vp.length);
      for (let i = 0; i < tv.length; i += 3) {
        const i0 = tv[i] * 3,
          i1 = tv[i + 1] * 3,
          i2 = tv[i + 2] * 3;
        const ux = vp[i1] - vp[i0],
          uy = vp[i1 + 1] - vp[i0 + 1],
          uz = vp[i1 + 2] - vp[i0 + 2];
        const vx = vp[i2] - vp[i0],
          vy = vp[i2 + 1] - vp[i0 + 1],
          vz = vp[i2 + 2] - vp[i0 + 2];
        const nx = uy * vz - uz * vy,
          ny = uz * vx - ux * vz,
          nz = ux * vy - uy * vx;
        for (const k of [i0, i1, i2]) {
          normals[k] += nx;
          normals[k + 1] += ny;
          normals[k + 2] += nz;
        }
      }
      const shifted = new Float32Array(vp.length);
      for (let i = 0; i < vp.length; i += 3) {
        const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
        shifted[i] = vp[i] - (normals[i] / l) * wallMm;
        shifted[i + 1] = vp[i + 1] - (normals[i + 1] / l) * wallMm;
        shifted[i + 2] = vp[i + 2] - (normals[i + 2] / l) * wallMm;
      }
      const innerData = new kernel.Mesh({
        numProp: 3,
        vertProperties: shifted,
        triVerts: tv,
      });
      const inner = new kernel.Manifold(innerData.merge());
      owned.push(inner);
      const iv = inner.volume();
      if (!inner.isEmpty() && iv > 1e-4 && iv < outerVol * 0.98) {
        const diff = outer.subtract(inner);
        owned.push(diff);
        if (!diff.isEmpty() && diff.volume() < outerVol * 0.98 && diff.volume() > outerVol * 0.02)
          shell = diff;
      }
    } catch {}

    // Fallback: centroid-centered scaled inner core.
    if (!shell) {
      const sx = (size.x - 2 * wallMm) / size.x;
      const sy = (size.y - 2 * wallMm) / size.y;
      const sz = (size.z - 2 * wallMm) / size.z;
      const inner = outer
        .translate([-center.x, -center.y, -center.z])
        .scale([sx, sy, sz])
        .translate([center.x, center.y, center.z]);
      owned.push(inner);
      const diff = outer.subtract(inner);
      owned.push(diff);
      if (diff.isEmpty() || diff.volume() >= outerVol * 0.99)
        throw Error("Could not hollow this geometry.");
      shell = diff;
    }

    let finalSolid = shell;
    if (drainMm > 0) {
      const g = new CylinderGeometry(
        drainMm / 2,
        drainMm / 2,
        wallMm * 4 + 4,
        32,
      ).rotateX(Math.PI / 2);
      g.translate(center.x, center.y, bb.min.z + wallMm);
      const drainData = new kernel.Mesh({
        numProp: 3,
        vertProperties: g.attributes.position.array,
        triVerts: g.index
          ? new Uint32Array(g.index.array)
          : Uint32Array.from(
              { length: g.attributes.position.count },
              (_, i) => i,
            ),
      });
      g.dispose();
      const hole = new kernel.Manifold(drainData.merge());
      owned.push(hole);
      const drained = shell.subtract(hole);
      owned.push(drained);
      if (!drained.isEmpty() && drained.volume() > 1e-4) finalSolid = drained;
    }

    const baseName = o.name || o.kind;
    const outName = baseName.includes("(Hollow)")
      ? baseName
      : (baseName + " (Hollow)").slice(0, 80);
    return packResult(finalSolid, {
      color: o.color,
      name: outName,
    });
  } finally {
    for (const item of owned) item.delete();
  }
}

export function repairMesh(kernel, o) {
  const owned = [];
  try {
    const m = toManifold(kernel, owned, o);
    if (m.isEmpty() || m.volume() < 1e-6)
      throw Error("Mesh could not be repaired into a closed solid.");
    return packResult(m, {
      color: o.color,
      name: o.name ? (o.name + " (Repaired)").slice(0, 80) : o.kind + " (Repaired)",
    });
  } finally {
    for (const item of owned) item.delete();
  }
}
