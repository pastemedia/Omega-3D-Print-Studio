import {
  Box3,
  BoxGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  Vector3,
} from "three";
import { mesh, part, packMesh } from "./model.mjs";

const round3 = (n) => Math.round(n * 1000) / 1000 || 0;

function extractLocalWelded(o) {
  const obj = mesh(o);
  const g = obj.geometry;
  const posAttr = g.attributes.position;
  const idxAttr = g.index;
  const count = idxAttr ? idxAttr.count : posAttr.count;
  const map = new Map();
  const verts = [];
  const faces = [];
  const getV = (x, y, z) => {
    const key =
      Math.round(x * 10000) +
      "," +
      Math.round(y * 10000) +
      "," +
      Math.round(z * 10000);
    let id = map.get(key);
    if (id === undefined) {
      id = verts.length / 3;
      map.set(key, id);
      verts.push(x, y, z);
    }
    return id;
  };
  for (let i = 0; i < count; i += 3) {
    const ids = [0, 1, 2].map((k) => {
      const vi = idxAttr ? idxAttr.getX(i + k) : i + k;
      return getV(posAttr.getX(vi), posAttr.getY(vi), posAttr.getZ(vi));
    });
    if (ids[0] !== ids[1] && ids[1] !== ids[2] && ids[0] !== ids[2]) {
      faces.push(ids[0], ids[1], ids[2]);
    }
  }
  g.dispose();
  obj.material.dispose();
  return {
    vertices: new Float32Array(verts),
    faces: new Uint32Array(faces),
  };
}

function packLocalToSolid(o, vertices, faces, extraRecipe = null) {
  const box = new Box3().setFromArray(vertices);
  const size = box.getSize(new Vector3());
  const center = box.getCenter(new Vector3());
  const outVerts = new Float32Array(vertices.length);
  for (let i = 0; i < vertices.length; i += 3) {
    outVerts[i] = vertices[i] - center.x;
    outVerts[i + 1] = vertices[i + 1] - center.y;
    outVerts[i + 2] = vertices[i + 2] - center.z;
  }
  // Compute world offset accounting for existing part center
  const res = {
    ...part("Solid"),
    ...(o.name ? { name: o.name } : {}),
    ...(o.extruder && o.extruder > 1 ? { extruder: o.extruder } : {}),
    color: o.color || "#47cdb6",
    x: round3(o.x || 0),
    y: round3(o.y || 0),
    z: round3(o.z || 0),
    rx: o.rx || 0,
    ry: o.ry || 0,
    angle: o.angle || 0,
    w: Math.max(1, round3(size.x)),
    d: Math.max(1, round3(size.y)),
    h: Math.max(1, round3(size.z)),
    mesh64: packMesh(outVerts, faces),
  };
  if (extraRecipe) res.cadRecipe = extraRecipe;
  else if (o.cadRecipe) res.cadRecipe = o.cadRecipe;
  return res;
}

/**
 * Builds vertex adjacency list (array of unique neighbor vertex indices) for fast smoothing.
 */
export function buildVertexNeighbors(vertCount, indices) {
  const sets = Array.from({ length: vertCount }, () => new Set());
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i],
      b = indices[i + 1],
      c = indices[i + 2];
    sets[a].add(b);
    sets[a].add(c);
    sets[b].add(a);
    sets[b].add(c);
    sets[c].add(a);
    sets[c].add(b);
  }
  return sets.map((s) => Uint32Array.from(s));
}

/**
 * Exact Loop Subdivision on closed manifold triangle meshes (with Warren's weights).
 */
export function subdivideGeometry(vertices, faces, iterations = 1) {
  let v = new Float32Array(vertices);
  let f = new Uint32Array(faces);
  const steps = Math.max(1, Math.min(3, Math.round(iterations)));

  for (let iter = 0; iter < steps; iter++) {
    const vCount = v.length / 3;
    const fCount = f.length / 3;
    if (fCount * 4 > 180000) {
      throw Error("Subdivision would exceed the 180,000 triangle limit.");
    }
    const edgeKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
    const edgeMap = new Map();
    const neighbors = Array.from({ length: vCount }, () => new Set());
    const boundaryNbrs = Array.from({ length: vCount }, () => new Set());

    for (let i = 0; i < f.length; i += 3) {
      const tri = [f[i], f[i + 1], f[i + 2]];
      for (let e = 0; e < 3; e++) {
        const a = tri[e],
          b = tri[(e + 1) % 3],
          opp = tri[(e + 2) % 3];
        neighbors[a].add(b);
        neighbors[b].add(a);
        const k = edgeKey(a, b);
        let entry = edgeMap.get(k);
        if (!entry) {
          entry = { a: Math.min(a, b), b: Math.max(a, b), opps: [], idx: -1 };
          edgeMap.set(k, entry);
        }
        entry.opps.push(opp);
      }
    }

    for (const entry of edgeMap.values()) {
      if (entry.opps.length === 1) {
        boundaryNbrs[entry.a].add(entry.b);
        boundaryNbrs[entry.b].add(entry.a);
      }
    }

    const newVerts = new Float32Array((vCount + edgeMap.size) * 3);

    // Even (original) vertices
    for (let i = 0; i < vCount; i++) {
      const ix = v[i * 3],
        iy = v[i * 3 + 1],
        iz = v[i * 3 + 2];
      const bn = boundaryNbrs[i];
      if (bn.size === 2) {
        const [p, q] = [...bn];
        newVerts[i * 3] = 0.75 * ix + 0.125 * (v[p * 3] + v[q * 3]);
        newVerts[i * 3 + 1] = 0.75 * iy + 0.125 * (v[p * 3 + 1] + v[q * 3 + 1]);
        newVerts[i * 3 + 2] = 0.75 * iz + 0.125 * (v[p * 3 + 2] + v[q * 3 + 2]);
      } else {
        const nbrs = neighbors[i];
        const n = nbrs.size;
        if (n === 0) {
          newVerts[i * 3] = ix;
          newVerts[i * 3 + 1] = iy;
          newVerts[i * 3 + 2] = iz;
        } else {
          const beta = n === 3 ? 3 / 16 : 3 / (8 * n);
          const selfW = 1 - n * beta;
          let sx = 0,
            sy = 0,
            sz = 0;
          for (const j of nbrs) {
            sx += v[j * 3];
            sy += v[j * 3 + 1];
            sz += v[j * 3 + 2];
          }
          newVerts[i * 3] = selfW * ix + beta * sx;
          newVerts[i * 3 + 1] = selfW * iy + beta * sy;
          newVerts[i * 3 + 2] = selfW * iz + beta * sz;
        }
      }
    }

    // Odd (edge midpoint) vertices
    let nextV = vCount;
    for (const entry of edgeMap.values()) {
      entry.idx = nextV++;
      const a = entry.a * 3,
        b = entry.b * 3;
      const o = entry.idx * 3;
      if (entry.opps.length === 2) {
        const c = entry.opps[0] * 3,
          d = entry.opps[1] * 3;
        newVerts[o] = 0.375 * (v[a] + v[b]) + 0.125 * (v[c] + v[d]);
        newVerts[o + 1] =
          0.375 * (v[a + 1] + v[b + 1]) + 0.125 * (v[c + 1] + v[d + 1]);
        newVerts[o + 2] =
          0.375 * (v[a + 2] + v[b + 2]) + 0.125 * (v[c + 2] + v[d + 2]);
      } else {
        newVerts[o] = 0.5 * (v[a] + v[b]);
        newVerts[o + 1] = 0.5 * (v[a + 1] + v[b + 1]);
        newVerts[o + 2] = 0.5 * (v[a + 2] + v[b + 2]);
      }
    }

    // Emit 4 sub-triangles per triangle preserving CCW winding
    const newFaces = new Uint32Array(fCount * 12);
    let fi = 0;
    for (let i = 0; i < f.length; i += 3) {
      const v0 = f[i],
        v1 = f[i + 1],
        v2 = f[i + 2];
      const e01 = edgeMap.get(edgeKey(v0, v1)).idx;
      const e12 = edgeMap.get(edgeKey(v1, v2)).idx;
      const e20 = edgeMap.get(edgeKey(v2, v0)).idx;
      newFaces[fi++] = v0;
      newFaces[fi++] = e01;
      newFaces[fi++] = e20;
      newFaces[fi++] = v1;
      newFaces[fi++] = e12;
      newFaces[fi++] = e01;
      newFaces[fi++] = v2;
      newFaces[fi++] = e20;
      newFaces[fi++] = e12;
      newFaces[fi++] = e01;
      newFaces[fi++] = e12;
      newFaces[fi++] = e20;
    }

    v = newVerts;
    f = newFaces;
  }

  return { vertices: v, faces: f };
}

function taubinSmoothPass(verts, neighbors, weight) {
  const n = verts.length / 3;
  const out = new Float32Array(verts.length);
  for (let i = 0; i < n; i++) {
    const nbrs = neighbors[i];
    if (!nbrs.length) {
      out[i * 3] = verts[i * 3];
      out[i * 3 + 1] = verts[i * 3 + 1];
      out[i * 3 + 2] = verts[i * 3 + 2];
      continue;
    }
    let sx = 0,
      sy = 0,
      sz = 0;
    for (let k = 0; k < nbrs.length; k++) {
      const j = nbrs[k] * 3;
      sx += verts[j];
      sy += verts[j + 1];
      sz += verts[j + 2];
    }
    const inv = 1 / nbrs.length;
    const x = verts[i * 3],
      y = verts[i * 3 + 1],
      z = verts[i * 3 + 2];
    out[i * 3] = x + weight * (sx * inv - x);
    out[i * 3 + 1] = y + weight * (sy * inv - y);
    out[i * 3 + 2] = z + weight * (sz * inv - z);
  }
  return out;
}

export function subdivideSolid(o, iterations = 1) {
  const { vertices, faces } = extractLocalWelded(o);
  const sub = subdivideGeometry(vertices, faces, iterations);
  return packLocalToSolid(o, sub.vertices, sub.faces, {
    type: "sculpt",
    op: "subdivide",
  });
}

export function smoothSolid(o, iterations = 3, lambda = 0.45, mu = -0.47) {
  const { vertices, faces } = extractLocalWelded(o);
  const neighbors = buildVertexNeighbors(vertices.length / 3, faces);
  let v = vertices;
  const passes = Math.max(1, Math.min(20, Math.round(iterations)));
  for (let i = 0; i < passes; i++) {
    v = taubinSmoothPass(v, neighbors, lambda);
    v = taubinSmoothPass(v, neighbors, mu);
  }
  return packLocalToSolid(o, v, faces, {
    type: "sculpt",
    op: "smooth",
  });
}

function pointToSegmentDist(px, py, pz, ax, ay, az, bx, by, bz) {
  const abx = bx - ax,
    aby = by - ay,
    abz = bz - az;
  const lenSq = abx * abx + aby * aby + abz * abz;
  let t = 0;
  if (lenSq > 1e-12) {
    t = Math.max(
      0,
      Math.min(
        1,
        ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / lenSq,
      ),
    );
  }
  return Math.hypot(
    px - (ax + t * abx),
    py - (ay + t * aby),
    pz - (az + t * abz),
  );
}

function detectSharpEdges(vertices, faces, angleDeg = 34) {
  const cosThresh = Math.cos((angleDeg * Math.PI) / 180);
  const edgeFaces = new Map();
  const triNormals = new Float32Array(faces.length);
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i] * 3,
      b = faces[i + 1] * 3,
      c = faces[i + 2] * 3;
    const ux = vertices[b] - vertices[a],
      uy = vertices[b + 1] - vertices[a + 1],
      uz = vertices[b + 2] - vertices[a + 2];
    const vx = vertices[c] - vertices[a],
      vy = vertices[c + 1] - vertices[a + 1],
      vz = vertices[c + 2] - vertices[a + 2];
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    triNormals[i] = nx / len;
    triNormals[i + 1] = ny / len;
    triNormals[i + 2] = nz / len;

    const ids = [faces[i], faces[i + 1], faces[i + 2]];
    for (let e = 0; e < 3; e++) {
      const u = ids[e],
        v = ids[(e + 1) % 3];
      const k = u < v ? `${u}|${v}` : `${v}|${u}`;
      let list = edgeFaces.get(k);
      if (!list) {
        list = [];
        edgeFaces.set(k, list);
      }
      list.push(i);
    }
  }
  const segs = [];
  for (const [k, list] of edgeFaces) {
    if (list.length !== 2) continue;
    const f0 = list[0],
      f1 = list[1];
    const dot =
      triNormals[f0] * triNormals[f1] +
      triNormals[f0 + 1] * triNormals[f1 + 1] +
      triNormals[f0 + 2] * triNormals[f1 + 2];
    if (dot < cosThresh) {
      const [u, v] = k.split("|").map(Number);
      segs.push([
        vertices[u * 3],
        vertices[u * 3 + 1],
        vertices[u * 3 + 2],
        vertices[v * 3],
        vertices[v * 3 + 1],
        vertices[v * 3 + 2],
      ]);
    }
  }
  return segs;
}

/**
 * Watertight 3D edge chamfer or smooth fillet around sharp dihedral creases (> 34°).
 */
export function bevelEdgesSolid(kernel, o, amount = 1.5, mode = "chamfer") {
  const amt = Math.max(0.2, Math.min(8, Number(amount) || 1.5));
  const orig = extractLocalWelded(o);
  const creaseSegs = detectSharpEdges(orig.vertices, orig.faces, 34);
  if (!creaseSegs.length) {
    return packLocalToSolid(o, orig.vertices, orig.faces, {
      type: "sculpt",
      op: mode,
      amount: amt,
    });
  }

  const box = new Box3().setFromArray(orig.vertices);
  const size = box.getSize(new Vector3());
  const diag = Math.hypot(size.x, size.y, size.z);
  const targetEdge = Math.max(
    mode === "fillet" ? amt * 0.65 : amt * 0.95,
    diag * 0.045,
  );

  const mData = new kernel.Mesh({
    numProp: 3,
    vertProperties: orig.vertices,
    triVerts: orig.faces,
  });
  let m = new kernel.Manifold(mData.merge());
  let ref = m.refineToLength(targetEdge);
  if (ref.numTri() > 60000) {
    ref.delete();
    ref = m.refineToLength(Math.max(targetEdge * 1.8, diag * 0.08));
  }
  const meshOut = ref.getMesh();
  const verts = new Float32Array(meshOut.vertProperties);
  const faces = new Uint32Array(meshOut.triVerts);
  m.delete();
  ref.delete();

  const vCount = verts.length / 3;
  const neighbors = buildVertexNeighbors(vCount, faces);

  // Measure distance of each vertex to nearest original sharp crease segment
  const creaseDist = new Float32Array(vCount);
  for (let i = 0; i < vCount; i++) {
    const px = verts[i * 3],
      py = verts[i * 3 + 1],
      pz = verts[i * 3 + 2];
    let best = Infinity;
    for (let s = 0; s < creaseSegs.length; s++) {
      const seg = creaseSegs[s];
      const d = pointToSegmentDist(
        px,
        py,
        pz,
        seg[0],
        seg[1],
        seg[2],
        seg[3],
        seg[4],
        seg[5],
      );
      if (d < best) best = d;
    }
    creaseDist[i] = best;
  }

  let outV = new Float32Array(verts);
  if (mode === "chamfer") {
    // Compute unit averaged face normals per vertex
    const vn = new Float32Array(vCount * 3);
    for (let i = 0; i < faces.length; i += 3) {
      const ia = faces[i],
        ib = faces[i + 1],
        ic = faces[i + 2];
      const a = ia * 3,
        b = ib * 3,
        c = ic * 3;
      const ux = verts[b] - verts[a],
        uy = verts[b + 1] - verts[a + 1],
        uz = verts[b + 2] - verts[a + 2];
      const vx = verts[c] - verts[a],
        vy = verts[c + 1] - verts[a + 1],
        vz = verts[c + 2] - verts[a + 2];
      const nx = uy * vz - uz * vy,
        ny = uz * vx - ux * vz,
        nz = ux * vy - uy * vx;
      for (const idx of [ia, ib, ic]) {
        vn[idx * 3] += nx;
        vn[idx * 3 + 1] += ny;
        vn[idx * 3 + 2] += nz;
      }
    }
    for (let i = 0; i < vCount; i++) {
      if (creaseDist[i] > Math.max(0.05, targetEdge * 0.12)) continue;
      let minEdge = Infinity;
      const x = verts[i * 3],
        y = verts[i * 3 + 1],
        z = verts[i * 3 + 2];
      for (const j of neighbors[i]) {
        const d = Math.hypot(
          verts[j * 3] - x,
          verts[j * 3 + 1] - y,
          verts[j * 3 + 2] - z,
        );
        if (d < minEdge) minEdge = d;
      }
      const nLen = Math.hypot(vn[i * 3], vn[i * 3 + 1], vn[i * 3 + 2]);
      if (nLen < 1e-8) continue;
      const push = Math.min(amt * 0.6, minEdge * 0.35);
      outV[i * 3] = x - (vn[i * 3] / nLen) * push;
      outV[i * 3 + 1] = y - (vn[i * 3 + 1] / nLen) * push;
      outV[i * 3 + 2] = z - (vn[i * 3 + 2] / nLen) * push;
    }
  } else {
    // Smooth localized Laplacian fillet near sharp edges
    const radius = amt * 1.45;
    for (let iter = 0; iter < 5; iter++) {
      const next = new Float32Array(outV);
      for (let i = 0; i < vCount; i++) {
        const d = creaseDist[i];
        if (d >= radius) continue;
        const t = 1 - d / radius;
        const w = t * t * 0.62;
        const nbrs = neighbors[i];
        if (!nbrs.length) continue;
        let sx = 0,
          sy = 0,
          sz = 0;
        for (let k = 0; k < nbrs.length; k++) {
          const j = nbrs[k] * 3;
          sx += outV[j];
          sy += outV[j + 1];
          sz += outV[j + 2];
        }
        const inv = 1 / nbrs.length;
        const p = i * 3;
        next[p] = outV[p] + w * (sx * inv - outV[p]);
        next[p + 1] = outV[p + 1] + w * (sy * inv - outV[p + 1]);
        next[p + 2] = outV[p + 2] + w * (sz * inv - outV[p + 2]);
      }
      outV = next;
    }
  }

  return packLocalToSolid(o, outV, faces, {
    type: "sculpt",
    op: mode,
    amount: amt,
  });
}

/**
 * Generates a high-density, 100% watertight base clay solid for organic sculpting.
 */
export function createSculptBase(shape = "sphere", size = 50, detail = 3) {
  let g;
  if (shape === "cube") {
    g = new BoxGeometry(size, size, size);
  } else if (shape === "bust") {
    g = new CylinderGeometry(size * 0.36, size * 0.44, size * 1.15, 16, 4);
  } else {
    g = new IcosahedronGeometry(size * 0.5, 1);
  }
  const posAttr = g.attributes.position;
  const idxAttr = g.index;
  const count = idxAttr ? idxAttr.count : posAttr.count;
  const map = new Map();
  const vList = [];
  const fList = [];
  const getV = (x, y, z) => {
    const key =
      Math.round(x * 10000) +
      "," +
      Math.round(y * 10000) +
      "," +
      Math.round(z * 10000);
    let id = map.get(key);
    if (id === undefined) {
      id = vList.length / 3;
      map.set(key, id);
      vList.push(x, y, z);
    }
    return id;
  };
  for (let i = 0; i < count; i += 3) {
    const ids = [0, 1, 2].map((k) => {
      const vi = idxAttr ? idxAttr.getX(i + k) : i + k;
      return getV(posAttr.getX(vi), posAttr.getY(vi), posAttr.getZ(vi));
    });
    if (ids[0] !== ids[1] && ids[1] !== ids[2] && ids[0] !== ids[2]) {
      fList.push(ids[0], ids[1], ids[2]);
    }
  }
  g.dispose();

  const subIters = shape === "sphere" ? Math.max(1, Math.min(3, detail - 1)) : Math.max(1, Math.min(2, detail));
  const sub = subdivideGeometry(
    new Float32Array(vList),
    new Uint32Array(fList),
    subIters,
  );
  // Rotate bust upright onto Z
  const verts = sub.vertices;
  if (shape === "bust") {
    for (let i = 0; i < verts.length; i += 3) {
      const y = verts[i + 1];
      verts[i + 1] = -verts[i + 2];
      verts[i + 2] = y;
    }
  }
  const box = new Box3().setFromArray(verts);
  const sz = box.getSize(new Vector3());
  const ctr = box.getCenter(new Vector3());
  for (let i = 0; i < verts.length; i += 3) {
    verts[i] -= ctr.x;
    verts[i + 1] -= ctr.y;
    verts[i + 2] -= ctr.z;
  }
  return {
    ...part("Solid"),
    name: `Sculpt ${shape === "cube" ? "Block" : shape === "bust" ? "Bust" : "Clay"}`,
    color: "#6ad1c2",
    x: 0,
    y: 0,
    z: 0,
    w: round3(sz.x),
    d: round3(sz.y),
    h: round3(sz.z),
    mesh64: packMesh(verts, sub.faces),
    cadRecipe: { type: "sculpt", base: shape },
  };
}

/**
 * Refines coarse primitives using Manifold-3D so they have enough vertex density for brushing.
 */
export function remeshForSculpt(kernel, o, targetTris = 3000) {
  const orig = extractLocalWelded(o);
  if (orig.faces.length / 3 >= targetTris) return o;
  const box = new Box3().setFromArray(orig.vertices);
  const size = box.getSize(new Vector3());
  const areaEst = 2 * (size.x * size.y + size.y * size.z + size.z * size.x);
  const targetEdge = Math.max(0.8, Math.sqrt((areaEst / targetTris) * 2.3));
  const mData = new kernel.Mesh({
    numProp: 3,
    vertProperties: orig.vertices,
    triVerts: orig.faces,
  });
  const m = new kernel.Manifold(mData.merge());
  const ref = m.refineToLength(targetEdge);
  const out = ref.getMesh();
  const res = packLocalToSolid(
    o,
    new Float32Array(out.vertProperties),
    new Uint32Array(out.triVerts),
    { type: "sculpt" },
  );
  m.delete();
  ref.delete();
  return res;
}

function applySingleStroke(positions, indices, hit, normal, opts, neighbors) {
  const {
    brush = "clay",
    radius = 8,
    strength = 0.5,
    dragDelta = null,
  } = opts;
  const rSq = radius * radius;
  const vCount = positions.length / 3;
  const affected = [];
  for (let i = 0; i < vCount; i++) {
    const p = i * 3;
    const dx = positions[p] - hit.x;
    const dy = positions[p + 1] - hit.y;
    const dz = positions[p + 2] - hit.z;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq >= rSq) continue;
    const t = 1 - dSq / rSq;
    affected.push([i, t * t]);
  }
  if (!affected.length) return 0;

  if (brush === "clay" || brush === "carve") {
    const sign = brush === "carve" ? -1 : 1;
    const amp = radius * 0.22 * strength * sign;
    for (const [i, w] of affected) {
      const p = i * 3;
      positions[p] += normal.x * amp * w;
      positions[p + 1] += normal.y * amp * w;
      positions[p + 2] += normal.z * amp * w;
    }
  } else if (brush === "grab" && dragDelta) {
    for (const [i, w] of affected) {
      const p = i * 3;
      positions[p] += dragDelta.x * w * Math.min(1, strength * 1.4);
      positions[p + 1] += dragDelta.y * w * Math.min(1, strength * 1.4);
      positions[p + 2] += dragDelta.z * w * Math.min(1, strength * 1.4);
    }
  } else if (brush === "pinch") {
    const pull = 0.28 * strength;
    for (const [i, w] of affected) {
      const p = i * 3;
      positions[p] += (hit.x - positions[p]) * w * pull;
      positions[p + 1] += (hit.y - positions[p + 1]) * w * pull;
      positions[p + 2] += (hit.z - positions[p + 2]) * w * pull;
    }
  } else if (brush === "flatten") {
    const k = 0.45 * strength;
    for (const [i, w] of affected) {
      const p = i * 3;
      const distPlane =
        (positions[p] - hit.x) * normal.x +
        (positions[p + 1] - hit.y) * normal.y +
        (positions[p + 2] - hit.z) * normal.z;
      positions[p] -= normal.x * distPlane * w * k;
      positions[p + 1] -= normal.y * distPlane * w * k;
      positions[p + 2] -= normal.z * distPlane * w * k;
    }
  } else if (brush === "smooth") {
    const nbrsList = neighbors || buildVertexNeighbors(vCount, indices);
    const k = 0.55 * strength;
    const updates = [];
    for (const [i, w] of affected) {
      const nbrs = nbrsList[i];
      if (!nbrs.length) continue;
      let sx = 0,
        sy = 0,
        sz = 0;
      for (let m = 0; m < nbrs.length; m++) {
        const j = nbrs[m] * 3;
        sx += positions[j];
        sy += positions[j + 1];
        sz += positions[j + 2];
      }
      const inv = 1 / nbrs.length;
      const p = i * 3;
      updates.push([
        p,
        positions[p] + (sx * inv - positions[p]) * w * k,
        positions[p + 1] + (sy * inv - positions[p + 1]) * w * k,
        positions[p + 2] + (sz * inv - positions[p + 2]) * w * k,
      ]);
    }
    for (const [p, nx, ny, nz] of updates) {
      positions[p] = nx;
      positions[p + 1] = ny;
      positions[p + 2] = nz;
    }
  }
  return affected.length;
}

/**
 * Applies a real-time 3D sculpting brush stroke directly onto a Float32Array position buffer.
 * Preserves manifold index topology so the mesh stays 100% watertight.
 */
export function applySculptBrush(positions, indices, hitLocal, hitNormal, opts = {}) {
  const nLen = Math.hypot(hitNormal.x, hitNormal.y, hitNormal.z) || 1;
  const nrm = {
    x: hitNormal.x / nLen,
    y: hitNormal.y / nLen,
    z: hitNormal.z / nLen,
  };
  const nbrs =
    opts.neighbors ||
    (opts.brush === "smooth"
      ? buildVertexNeighbors(positions.length / 3, indices)
      : null);
  let modifiedCount = applySingleStroke(positions, indices, hitLocal, nrm, opts, nbrs);
  let mirrored = false;
  if (opts.symmetryX && Math.abs(hitLocal.x) > 0.2) {
    mirrored = true;
    const mHit = { x: -hitLocal.x, y: hitLocal.y, z: hitLocal.z };
    const mNrm = { x: -nrm.x, y: nrm.y, z: nrm.z };
    const mOpts = opts.dragDelta
      ? {
          ...opts,
          dragDelta: {
            x: -opts.dragDelta.x,
            y: opts.dragDelta.y,
            z: opts.dragDelta.z,
          },
        }
      : opts;
    modifiedCount += applySingleStroke(positions, indices, mHit, mNrm, mOpts, nbrs);
  }
  return { modifiedCount, mirrored };
}

/**
 * Packs a live-sculpted vertex/index buffer back into an Omega watertight Solid part.
 */
export function packSculptedGeometry(o, positions, indices) {
  return packLocalToSolid(o, positions, indices, {
    type: "sculpt",
    base: o.cadRecipe?.base,
  });
}
