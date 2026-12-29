import { mesh, part, valid, packMesh } from "./model.mjs";
import { getBuiltinFont, glyphToShapes, contourToPoly } from "./fonts.mjs";
import {
  Vector3,
  Box3,
  BoxGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Shape,
  BufferGeometry,
  Float32BufferAttribute,
} from "three";

const round = (n) => Math.round(n * 1000) / 1000 || 0;

function cloneOperand(o, depth = 0) {
  const copy = { ...o };
  if (copy.recipe && depth < 5) {
    copy.recipe = {
      op: copy.recipe.op,
      basePos: copy.recipe.basePos ? [...copy.recipe.basePos] : undefined,
      left: cloneOperand(copy.recipe.left, depth + 1),
      right: cloneOperand(copy.recipe.right, depth + 1),
    };
  } else {
    delete copy.recipe;
  }
  return copy;
}

function geomToManifold(kernel, owned, g) {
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

function toManifold(kernel, owned, o) {
  const obj = mesh(o),
    g = obj.geometry.applyMatrix4(obj.matrixWorld);
  const m = geomToManifold(kernel, owned, g);
  g.dispose();
  obj.material.dispose();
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
    color: meta.color || "#47cdb6",
    x: round(center.x),
    y: round(center.y),
    z: round(bounds.min.z),
    w: round(size.x),
    d: round(size.y),
    h: round(size.z),
    mesh64: packMesh(vertProperties, triVerts),
  };
  if (meta.recipe) {
    out.recipe = {
      ...meta.recipe,
      basePos: [out.x, out.y, out.z],
    };
  }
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
  const basePos = solid.recipe.basePos || [solid.x, solid.y, solid.z];
  const shiftX = (solid.x || 0) - (basePos[0] || 0);
  const shiftY = (solid.y || 0) - (basePos[1] || 0);
  const shiftZ = (solid.z || 0) - (basePos[2] || 0);
  const nextOp = patch.op || solid.recipe.op;
  const nextLeft = patch.left
    ? { ...solid.recipe.left, ...patch.left }
    : structuredClone(solid.recipe.left);
  const nextRight = structuredClone(solid.recipe.right);
  if (patch.dx) nextRight.x = round((nextRight.x || 0) + patch.dx);
  if (patch.dy) nextRight.y = round((nextRight.y || 0) + patch.dy);
  if (patch.dz) nextRight.z = round((nextRight.z || 0) + patch.dz);
  const res = combine(kernel, nextLeft, nextRight, nextOp);
  res.x = round(res.x + shiftX);
  res.y = round(res.y + shiftY);
  res.z = round(res.z + shiftZ);
  if (solid.rx !== undefined) res.rx = solid.rx;
  if (solid.ry !== undefined) res.ry = solid.ry;
  res.angle = solid.angle || 0;
  if (solid.name) res.name = solid.name;
  res.color = solid.color;
  return res;
}

function ptInTri2D(px, py, ax, ay, bx, by, cx, cy) {
  const s1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  const s2 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
  const s3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
  return (s1 >= -1e-4 && s2 >= -1e-4 && s3 >= -1e-4) || (s1 <= 1e-4 && s2 <= 1e-4 && s3 <= 1e-4);
}

function findBottomDrainSpot(outerMesh, bb, wallMm, fallbackCenter) {
  const vp = outerMesh.vertProperties;
  const tv = outerMesh.triVerts;
  const zThresh = bb.min.z + Math.max(0.5, wallMm * 0.6);
  let bestArea = 0;
  let best = null;
  for (let i = 0; i < tv.length; i += 3) {
    const i0 = tv[i] * 3,
      i1 = tv[i + 1] * 3,
      i2 = tv[i + 2] * 3;
    const z0 = vp[i0 + 2],
      z1 = vp[i1 + 2],
      z2 = vp[i2 + 2];
    if (z0 > zThresh || z1 > zThresh || z2 > zThresh) continue;
    const ux = vp[i1] - vp[i0],
      uy = vp[i1 + 1] - vp[i0 + 1],
      uz = z1 - z0;
    const vx = vp[i2] - vp[i0],
      vy = vp[i2 + 1] - vp[i0 + 1],
      vz = z2 - z0;
    const nz = ux * vy - uy * vx;
    if (nz >= 0) continue; // Only downward-facing bottom triangles
    if (
      ptInTri2D(
        fallbackCenter.x,
        fallbackCenter.y,
        vp[i0],
        vp[i0 + 1],
        vp[i1],
        vp[i1 + 1],
        vp[i2],
        vp[i2 + 1],
      )
    ) {
      return [fallbackCenter.x, fallbackCenter.y];
    }
    const area = Math.hypot(
      uy * vz - uz * vy,
      uz * vx - ux * vz,
      nz,
    );
    if (area > bestArea) {
      bestArea = area;
      best = [
        (vp[i0] + vp[i1] + vp[i2]) / 3,
        (vp[i0 + 1] + vp[i1 + 1] + vp[i2 + 1]) / 3,
      ];
    }
  }
  return best || [fallbackCenter.x, fallbackCenter.y];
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
        if (
          !diff.isEmpty() &&
          diff.volume() < outerVol * 0.98 &&
          diff.volume() > outerVol * 0.02
        )
          shell = diff;
      }
    } catch {}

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
      const [dx, dy] = findBottomDrainSpot(outerMesh, bb, wallMm, center);
      const g = new CylinderGeometry(
        drainMm / 2,
        drainMm / 2,
        wallMm * 4 + 4,
        32,
      ).rotateX(Math.PI / 2);
      g.translate(dx, dy, bb.min.z + wallMm);
      const hole = geomToManifold(kernel, owned, g);
      g.dispose();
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
      name: o.name
        ? (o.name + " (Repaired)").slice(0, 80)
        : o.kind + " (Repaired)",
    });
  } finally {
    for (const item of owned) item.delete();
  }
}

export function mirrorSolid(kernel, o, axis = "x") {
  if (!["x", "y", "z"].includes(axis)) throw Error("Invalid mirror axis.");
  const owned = [];
  try {
    const m = toManifold(kernel, owned, o);
    const vec = [
      axis === "x" ? 1 : 0,
      axis === "y" ? 1 : 0,
      axis === "z" ? 1 : 0,
    ];
    const mirrored = m.mirror(vec);
    owned.push(mirrored);
    const base = o.name || o.kind;
    return packResult(mirrored, {
      color: o.color,
      name: (base + " (Mir " + axis.toUpperCase() + ")").slice(0, 80),
    });
  } finally {
    for (const item of owned) item.delete();
  }
}

export function splitSolid(
  kernel,
  o,
  axis = "z",
  offsetMm = 0,
  addPins = true,
) {
  if (!["x", "y", "z"].includes(axis)) throw Error("Invalid split axis.");
  const owned = [];
  try {
    const m = toManifold(kernel, owned, o);
    const bb = new Box3().setFromArray(m.getMesh().vertProperties);
    const center = bb.getCenter(new Vector3());
    const size = bb.getSize(new Vector3());
    const cutVal = center[axis] + (Number(offsetMm) || 0);
    if (cutVal <= bb.min[axis] + 0.5 || cutVal >= bb.max[axis] - 0.5)
      throw Error("Split plane falls outside or too close to part edge.");

    const big = Math.max(size.x, size.y, size.z) * 4 + 200;
    const gA = new BoxGeometry(big, big, big);
    const gB = new BoxGeometry(big, big, big);
    const posA = center.clone(),
      posB = center.clone();
    posA[axis] = cutVal - big / 2;
    posB[axis] = cutVal + big / 2;
    gA.translate(posA.x, posA.y, posA.z);
    gB.translate(posB.x, posB.y, posB.z);
    const boxA = geomToManifold(kernel, owned, gA);
    const boxB = geomToManifold(kernel, owned, gB);
    gA.dispose();
    gB.dispose();

    let partA = m.intersect(boxA);
    let partB = m.intersect(boxB);
    owned.push(partA, partB);
    if (partA.isEmpty() || partB.isEmpty())
      throw Error("Split produced an empty half.");

    if (addPins) {
      const otherAxes = ["x", "y", "z"].filter((a) => a !== axis);
      const span0 = size[otherAxes[0]];
      const span1 = size[otherAxes[1]];
      const minThickness = Math.min(cutVal - bb.min[axis], bb.max[axis] - cutVal);
      if (Math.min(span0, span1) >= 12 && minThickness >= 5) {
        const pinLen = Math.min(4, minThickness * 0.65);
        const pinR = 1.8;
        const holeR = 2.0;
        const holeLen = pinLen + 0.6;
        const offsets =
          span0 >= 22 ? [-span0 * 0.25, span0 * 0.25] : [0];
        for (const off of offsets) {
          const pinGeo = new CylinderGeometry(pinR, pinR, pinLen * 2, 20);
          const holeGeo = new CylinderGeometry(holeR, holeR, holeLen * 2, 20);
          if (axis === "z") {
            pinGeo.rotateX(Math.PI / 2);
            holeGeo.rotateX(Math.PI / 2);
          } else if (axis === "x") {
            pinGeo.rotateZ(Math.PI / 2);
            holeGeo.rotateZ(Math.PI / 2);
          }
          const pt = center.clone();
          pt[axis] = cutVal;
          pt[otherAxes[0]] += off;
          pinGeo.translate(pt.x, pt.y, pt.z);
          holeGeo.translate(pt.x, pt.y, pt.z);
          const pin = geomToManifold(kernel, owned, pinGeo);
          const hole = geomToManifold(kernel, owned, holeGeo);
          pinGeo.dispose();
          holeGeo.dispose();
          const aNext = partA.add(pin);
          const bNext = partB.subtract(hole);
          owned.push(aNext, bNext);
          if (!aNext.isEmpty() && !bNext.isEmpty()) {
            partA = aNext;
            partB = bNext;
          }
        }
      }
    }

    const baseName = o.name || o.kind;
    const solidA = packResult(partA, {
      color: o.color,
      name: (baseName + " A").slice(0, 80),
    });
    const solidB = packResult(partB, {
      color: o.color,
      name: (baseName + " B").slice(0, 80),
    });
    solidA.z = 0;
    solidB.z = 0;
    solidA.x = round(solidA.x - solidA.w / 2 - 4);
    solidB.x = round(solidB.x + solidB.w / 2 + 4);
    return [solidA, solidB];
  } finally {
    for (const item of owned) item.delete();
  }
}

// Offline 5x7 pixel-block font for watertight 3D text generation (zero external font files).
const FONT_5X7 = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01111", "10000", "10000", "10111", "10001", "10001", "01110"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
  J: ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  0: ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  1: ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  2: ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  3: ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  4: ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  5: ["11111", "10000", "10000", "11110", "00001", "00001", "11110"],
  6: ["01110", "10000", "10000", "11110", "10001", "10001", "01110"],
  7: ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  8: ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  9: ["01110", "10001", "10001", "01111", "00001", "00001", "01110"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"],
  _: ["00000", "00000", "00000", "00000", "00000", "00000", "11111"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

function makeRoundedRectShape(w, h, r) {
  const hw = w * 0.5,
    hh = h * 0.5;
  const rad = Math.max(0, Math.min(r, hw * 0.9, hh * 0.9));
  const s = new Shape();
  s.moveTo(-hw + rad, -hh);
  s.lineTo(hw - rad, -hh);
  if (rad > 0) s.absarc(hw - rad, -hh + rad, rad, -Math.PI / 2, 0, false);
  s.lineTo(hw, hh - rad);
  if (rad > 0) s.absarc(hw - rad, hh - rad, rad, 0, Math.PI / 2, false);
  s.lineTo(-hw + rad, hh);
  if (rad > 0) s.absarc(-hw + rad, hh - rad, rad, Math.PI / 2, Math.PI, false);
  s.lineTo(-hw, -hh + rad);
  if (rad > 0) s.absarc(-hw + rad, -hh + rad, rad, Math.PI, Math.PI * 1.5, false);
  s.closePath();
  return s;
}

export function createTextSolid(
  kernel,
  text,
  sizeMm = 14,
  depthMm = 3,
  baseMm = 2,
  color = "#47cdb6",
  opts = {},
) {
  const fontChoice = opts?.font ?? "sans";
  const bevelMm = Number.isFinite(Number(opts?.bevelMm))
    ? Math.max(0, Math.min(2, Number(opts.bevelMm)))
    : 0;
  const owned = [];
  try {
    if (fontChoice === "block") {
      const clean = String(text || "")
        .toUpperCase()
        .trim()
        .slice(0, 16);
      if (!clean) throw Error("Enter at least one character.");
      const px = Math.max(0.5, sizeMm / 7);
      const gap = px * 0.02;
      const totalCols = clean.length * 6 - 1;
      const totalW = totalCols * px;
      const totalH = 7 * px;
      const pieces = [];
      for (let ci = 0; ci < clean.length; ci++) {
        const glyph = FONT_5X7[clean[ci]] || FONT_5X7[" "];
        for (let r = 0; r < 7; r++) {
          let c = 0;
          while (c < 5) {
            if (glyph[r][c] !== "1") {
              c++;
              continue;
            }
            let end = c;
            while (end + 1 < 5 && glyph[r][end + 1] === "1") end++;
            const runLen = end - c + 1;
            const bw = runLen * px + gap;
            const bh = px + gap;
            const bx = (ci * 6 + c + runLen / 2) * px - totalW / 2;
            const by = totalH / 2 - (r + 0.5) * px;
            const g = new BoxGeometry(bw, bh, depthMm);
            g.translate(bx, by, baseMm + depthMm / 2);
            pieces.push(geomToManifold(kernel, owned, g));
            g.dispose();
            c = end + 1;
          }
        }
      }
      if (!pieces.length) throw Error("No printable characters in text.");
      if (baseMm > 0) {
        const bg = new BoxGeometry(
          totalW + px * 4,
          totalH + px * 4,
          baseMm + 0.05,
        );
        bg.translate(0, 0, baseMm / 2);
        pieces.unshift(geomToManifold(kernel, owned, bg));
        bg.dispose();
      }
      const merged = kernel.Manifold.union(pieces);
      owned.push(merged);
      if (merged.isEmpty()) throw Error("Could not generate text mesh.");
      const res = packResult(merged, {
        color,
        name: ("Text: " + clean).slice(0, 80),
      });
      res.x = 0;
      res.y = 0;
      res.z = 0;
      return res;
    }

    // Smooth vector / TrueType font mode (multiline + mixed case + optional bevel)
    const raw = String(text || "").replaceAll("\r\n", "\n").slice(0, 48);
    const lines = raw
      .split("\n")
      .map((l) => l.trimEnd())
      .filter((l, i, arr) => l.length > 0 || (arr.length > 1 && i < arr.length - 1));
    const nonEmpty = lines.some((l) => l.trim().length > 0);
    if (!nonEmpty) throw Error("Enter at least one character.");

    const fontObj =
      typeof fontChoice === "object" && typeof fontChoice?.getGlyph === "function"
        ? fontChoice
        : getBuiltinFont(fontChoice);
    const refHeight = fontObj.ascender || fontObj.unitsPerEm * 0.75;
    const scale = sizeMm / refHeight;
    const lineHeight = sizeMm * 1.25;
    const bev = Math.min(bevelMm, depthMm * 0.3);
    const extrudeDepth = Math.max(0.4, depthMm - (bev > 0 ? bev * 2 : 0));
    const overlap = baseMm > 0 ? 0.05 : 0;

    const pieces = [];
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;

    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      const glyphs = [];
      let lineAdv = 0;
      for (const ch of line) {
        const g = fontObj.getGlyph(ch);
        glyphs.push({ g, x: lineAdv });
        lineAdv += g.adv || Math.round(fontObj.unitsPerEm * 0.5);
      }
      const startX = -(lineAdv * scale) * 0.5;
      const lineY = ((lines.length - 1) * 0.5 - li) * lineHeight;
      for (const { g, x } of glyphs) {
        if (!g?.contours?.length) continue;
        const ox = startX + x * scale;
        const oy = lineY;
        const polys = g.contours
          .map((ct) => contourToPoly(ct, scale, ox, oy, 6).map((p) => [p.x, p.y]))
          .filter((p) => p.length >= 3);
        if (!polys.length) continue;

        let glyphManifold = null;
        if (bev > 0) {
          // Try smooth angled bevel via ExtrudeGeometry first.
          try {
            const shapes = glyphToShapes(g, scale, ox, oy);
            if (shapes.length) {
              const geo = new ExtrudeGeometry(shapes, {
                depth: extrudeDepth,
                curveSegments: 6,
                bevelEnabled: true,
                bevelThickness: bev,
                bevelSize: bev * 0.65,
                bevelSegments: 2,
              });
              geo.translate(0, 0, baseMm + bev);
              try {
                glyphManifold = geomToManifold(kernel, owned, geo);
              } finally {
                geo.dispose();
              }
            }
          } catch {
            glyphManifold = null;
          }
        }

        if (!glyphManifold) {
          // Guaranteed-manifold CrossSection extrusion (handles CW TrueType and CCW fonts).
          const signedArea = (poly) => {
            let a = 0;
            for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
              a += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
            }
            return a * 0.5;
          };
          let maxAbs = 0,
            maxArea = 0;
          for (const poly of polys) {
            const sa = signedArea(poly);
            if (Math.abs(sa) > maxAbs) {
              maxAbs = Math.abs(sa);
              maxArea = sa;
            }
          }
          const oriented =
            maxArea < 0 ? polys.map((p) => p.slice().reverse()) : polys;
          let cs = new kernel.CrossSection(oriented, "EvenOdd");
          if (cs.isEmpty()) {
            cs.delete();
            cs = new kernel.CrossSection(
              oriented.map((p) => p.slice().reverse()),
              "EvenOdd",
            );
          }
          if (cs.isEmpty()) {
            cs.delete();
            continue;
          }
          const hTotal = depthMm + overlap;
          const rawM = cs.extrude(hTotal);
          cs.delete();
          if (rawM.isEmpty()) {
            rawM.delete();
            continue;
          }
          glyphManifold = rawM.translate([0, 0, baseMm - overlap]);
          rawM.delete();
          owned.push(glyphManifold);
        }

        const bb = glyphManifold.boundingBox();
        minX = Math.min(minX, bb.min[0]);
        maxX = Math.max(maxX, bb.max[0]);
        minY = Math.min(minY, bb.min[1]);
        maxY = Math.max(maxY, bb.max[1]);
        pieces.push(glyphManifold);
      }
    }
    if (!pieces.length) {
      throw Error("No printable vector glyphs found for that text/font.");
    }
    if (baseMm > 0) {
      const pad = 3.5;
      const pw = Math.max(6, maxX - minX + pad * 2);
      const ph = Math.max(6, maxY - minY + pad * 2);
      const pcx = (minX + maxX) * 0.5;
      const pcy = (minY + maxY) * 0.5;
      const baseShape = makeRoundedRectShape(pw, ph, 3);
      const bg = new ExtrudeGeometry(baseShape, {
        depth: baseMm + 0.05,
        curveSegments: 10,
        bevelEnabled: false,
      });
      bg.translate(pcx, pcy, 0);
      try {
        pieces.unshift(geomToManifold(kernel, owned, bg));
      } finally {
        bg.dispose();
      }
    }
    const merged = kernel.Manifold.union(pieces);
    owned.push(merged);
    if (merged.isEmpty()) throw Error("Could not generate text mesh.");
    const firstLine = lines.find((l) => l.trim().length > 0).trim();
    const res = packResult(merged, {
      color,
      name: ("Text: " + firstLine).slice(0, 80),
    });
    res.x = 0;
    res.y = 0;
    res.z = 0;
    return res;
  } finally {
    for (const item of owned) item.delete();
  }
}
