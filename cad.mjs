import { Vector3, Box3, CatmullRomCurve3 } from "three";
import { part, packMesh, valid } from "./model.mjs";
import { getBuiltinFont, contourToPoly } from "./fonts.mjs";

const round3 = (n) => Math.round(n * 1000) / 1000 || 0;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function packVerticesFaces(vertices, faces, meta = {}) {
  const v =
    vertices instanceof Float32Array ? vertices : new Float32Array(vertices);
  const f = faces instanceof Uint32Array ? faces : Uint32Array.from(faces);
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i],
      y = v[i + 1],
      z = v[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  for (let i = 0; i < v.length; i += 3) {
    v[i] -= cx;
    v[i + 1] -= cy;
    v[i + 2] -= minZ;
  }
  const out = {
    ...part("Solid"),
    ...(meta.name ? { name: String(meta.name).slice(0, 80) } : {}),
    color: meta.color || "#47cdb6",
    x: 0,
    y: 0,
    z: 0,
    w: round3(maxX - minX),
    d: round3(maxY - minY),
    h: round3(maxZ - minZ),
    mesh64: packMesh(v, f),
  };
  if (!valid({ version: 1, bed: "Prusa MK4S", parts: [out] })) {
    throw Error("Generated solid exceeds supported size or mesh limits.");
  }
  return out;
}

function packManifoldSolid(m, meta = {}) {
  if (!m || m.isEmpty() || m.volume() < 1e-5) {
    throw Error("Operation produced an empty solid.");
  }
  const { vertProperties, triVerts } = m.getMesh();
  const bb = new Box3().setFromArray(vertProperties);
  const center = bb.getCenter(new Vector3());
  const size = bb.getSize(new Vector3());
  const v = new Float32Array(vertProperties.length);
  for (let i = 0; i < vertProperties.length; i += 3) {
    v[i] = vertProperties[i] - center.x;
    v[i + 1] = vertProperties[i + 1] - center.y;
    v[i + 2] = vertProperties[i + 2] - bb.min.z;
  }
  const out = {
    ...part("Solid"),
    ...(meta.name ? { name: String(meta.name).slice(0, 80) } : {}),
    color: meta.color || "#47cdb6",
    x: 0,
    y: 0,
    z: 0,
    w: round3(size.x),
    d: round3(size.y),
    h: round3(size.z),
    mesh64: packMesh(v, triVerts),
  };
  if (!valid({ version: 1, bed: "Prusa MK4S", parts: [out] })) {
    throw Error("Generated solid exceeds supported size or mesh limits.");
  }
  return out;
}

function signedArea2D(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  }
  return a * 0.5;
}

// ---------------------------------------------------------------------------
// 1. 2D Profile Sketcher (Extrude & 360° Revolve)
// ---------------------------------------------------------------------------

export const SKETCH_PRESETS = {
  bracket: {
    label: "L-Bracket (Extrude)",
    mode: "extrude",
    points: [
      [0, 0],
      [45, 0],
      [45, 8],
      [16, 8],
      [8, 16],
      [8, 40],
      [0, 40],
    ],
  },
  shaft: {
    label: "Stepped Shaft (Revolve)",
    mode: "revolve",
    points: [
      [0, 0],
      [16, 0],
      [16, 8],
      [10, 8],
      [10, 24],
      [6, 24],
      [6, 36],
      [0, 36],
    ],
  },
  pulley: {
    label: "V-Belt Pulley (Revolve)",
    mode: "revolve",
    points: [
      [4, 0],
      [22, 0],
      [22, 3],
      [15, 7],
      [15, 11],
      [22, 15],
      [22, 18],
      [4, 18],
    ],
  },
  goblet: {
    label: "Goblet / Trophy (Revolve)",
    mode: "revolve",
    points: [
      [0, 0],
      [22, 0],
      [22, 4],
      [6, 7],
      [5, 22],
      [10, 26],
      [24, 38],
      [26, 56],
      [22, 56],
      [20, 39],
      [8, 29],
      [0, 29],
    ],
  },
  cam: {
    label: "Cam Lobe (Extrude)",
    mode: "extrude",
    points: [
      [0, -14],
      [14, -12],
      [22, 0],
      [14, 12],
      [4, 14],
      [-6, 30],
      [-14, 28],
      [-14, -10],
    ],
  },
};

export function createSketchSolid(
  kernel,
  {
    points = [],
    mode = "extrude",
    heightMm = 12,
    twistDeg = 0,
    scaleTop = 1,
    revolveDeg = 360,
    segments = 48,
    color = "#47cdb6",
    name = "Sketch",
  } = {},
) {
  if (!Array.isArray(points) || points.length < 3) {
    throw Error("Draw at least 3 profile points.");
  }
  const clean = [];
  for (const pt of points) {
    const x = Number(pt[0]),
      y = Number(pt[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const prev = clean[clean.length - 1];
    if (!prev || Math.hypot(x - prev[0], y - prev[1]) >= 0.05) {
      clean.push([x, y]);
    }
  }
  if (
    clean.length > 2 &&
    Math.hypot(
      clean[0][0] - clean[clean.length - 1][0],
      clean[0][1] - clean[clean.length - 1][1],
    ) < 0.05
  ) {
    clean.pop();
  }
  if (clean.length < 3) {
    throw Error("Profile must have at least 3 distinct points.");
  }

  let poly = clean;
  if (mode === "revolve") {
    let minX = Infinity;
    for (const [x] of poly) if (x < minX) minX = x;
    if (minX < 0) poly = poly.map(([x, y]) => [x - minX, y]);
  }
  if (Math.abs(signedArea2D(poly)) < 0.1) {
    throw Error("Profile has zero area or self-intersects.");
  }
  if (signedArea2D(poly) < 0) poly = poly.slice().reverse();

  const owned = [];
  try {
    let cs = new kernel.CrossSection([poly], "EvenOdd");
    if (cs.isEmpty()) {
      cs.delete();
      cs = new kernel.CrossSection([poly.slice().reverse()], "EvenOdd");
    }
    owned.push(cs);
    if (cs.isEmpty()) {
      throw Error("Could not build valid 2D profile (check for self-intersections).");
    }

    let solid;
    if (mode === "revolve") {
      const segs = Math.round(clamp(Number(segments) || 48, 12, 96));
      const deg = clamp(Number(revolveDeg) || 360, 15, 360);
      solid = cs.revolve(segs, deg);
    } else {
      const h = clamp(Number(heightMm) || 12, 1, 250);
      const tw = clamp(Number(twistDeg) || 0, -360, 360);
      const st = clamp(Number(scaleTop) || 1, 0.1, 3);
      const nDiv = Math.abs(tw) > 0.1 || Math.abs(st - 1) > 0.001 ? 16 : 1;
      solid = cs.extrude(h, nDiv, tw, [st, st]);
    }
    owned.push(solid);
    return packManifoldSolid(solid, {
      color,
      name: name || (mode === "revolve" ? "Revolve" : "Extrude"),
    });
  } finally {
    for (const obj of owned) obj?.delete?.();
  }
}

// ---------------------------------------------------------------------------
// 2. Loft (Morph between two 2D profiles, solid or hollow duct/nozzle)
// ---------------------------------------------------------------------------

function rayPolyRadius(angle, verts) {
  const dx = Math.cos(angle),
    dy = Math.sin(angle);
  let best = Infinity;
  for (let i = 0; i < verts.length; i++) {
    const [x1, y1] = verts[i];
    const [x2, y2] = verts[(i + 1) % verts.length];
    const ex = x2 - x1,
      ey = y2 - y1;
    const denom = dx * ey - dy * ex;
    if (Math.abs(denom) < 1e-10) continue;
    const t = (x1 * ey - y1 * ex) / denom;
    const u = (x1 * dy - y1 * dx) / denom;
    if (t > 1e-6 && u >= -1e-6 && u <= 1 + 1e-6 && t < best) best = t;
  }
  return Number.isFinite(best) ? best : 1;
}

function regularPolyVerts(sides, rot = 0) {
  const v = [];
  for (let i = 0; i < sides; i++) {
    const a = rot + (i * 2 * Math.PI) / sides;
    v.push([Math.cos(a), Math.sin(a)]);
  }
  return v;
}

function profileLoop(shape, w, d, N = 64) {
  const hw = w * 0.5,
    hd = d * 0.5;
  const pts = new Array(N);
  let poly = null;
  if (shape === "square") {
    poly = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
  } else if (shape === "hex") {
    poly = regularPolyVerts(6, 0);
  } else if (shape === "oct") {
    poly = regularPolyVerts(8, Math.PI / 8);
  } else if (shape === "star") {
    poly = [];
    for (let i = 0; i < 10; i++) {
      const a = Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 === 0 ? 1.0 : 0.48;
      poly.push([r * Math.cos(a), r * Math.sin(a)]);
    }
  }
  for (let i = 0; i < N; i++) {
    const th = (i * 2 * Math.PI) / N;
    const c = Math.cos(th),
      s = Math.sin(th);
    let ux, uy;
    if (poly) {
      const r = rayPolyRadius(th, poly);
      ux = c * r;
      uy = s * r;
    } else if (shape === "rounded") {
      // Superellipse (p = 6) for smooth rounded-rectangle transition
      ux = Math.sign(c) * Math.pow(Math.abs(c), 1 / 3);
      uy = Math.sign(s) * Math.pow(Math.abs(s), 1 / 3);
    } else if (shape === "dshape") {
      ux = c;
      uy = Math.max(-0.7, s);
    } else {
      ux = c;
      uy = s;
    }
    pts[i] = [ux * hw, uy * hd];
  }
  return pts;
}

export function createLoftSolid({
  bottomShape = "square",
  bottomW = 40,
  bottomD = 40,
  topShape = "circle",
  topW = 24,
  topD = 24,
  heightMm = 45,
  twistDeg = 0,
  wallMm = 0,
  segments = 64,
  steps = 28,
  color = "#54b8df",
  name = "Loft",
} = {}) {
  const bw = Number(bottomW),
    bd = Number(bottomD),
    tw = Number(topW),
    td = Number(topD),
    h = Number(heightMm),
    wall = Number(wallMm) || 0;
  if (![bw, bd, tw, td].every((v) => Number.isFinite(v) && v >= 4 && v <= 240)) {
    throw Error("Loft dimensions must be between 4 and 240 mm.");
  }
  if (!Number.isFinite(h) || h < 2 || h > 240) {
    throw Error("Loft height must be between 2 and 240 mm.");
  }
  if (!Number.isFinite(wall) || wall < 0 || wall > 20) {
    throw Error("Wall thickness must be between 0 and 20 mm.");
  }
  const hollow = wall > 0;
  if (hollow && wall >= Math.min(bw, bd, tw, td) * 0.42) {
    throw Error("Wall thickness is too thick for the smallest cross-section.");
  }
  const N = Math.round(clamp(Number(segments) || 64, 24, 96));
  const K = Math.round(clamp(Number(steps) || 28, 8, 60));
  const botLoop = profileLoop(bottomShape, bw, bd, N);
  const topLoop = profileLoop(topShape, tw, td, N);
  const twistRad = (clamp(Number(twistDeg) || 0, -360, 360) * Math.PI) / 180;

  const verts = [];
  const faces = [];
  const pushV = (x, y, z) => {
    verts.push(x, y, z);
    return verts.length / 3 - 1;
  };
  const tri = (a, b, c) => faces.push(a, b, c);

  const outerRings = [];
  const innerRings = [];
  for (let k = 0; k <= K; k++) {
    const t = k / K;
    const z = t * h;
    const ang = t * twistRad;
    const ca = Math.cos(ang),
      sa = Math.sin(ang);
    const oRing = new Array(N);
    const iRing = hollow ? new Array(N) : null;
    for (let i = 0; i < N; i++) {
      const lx = botLoop[i][0] + (topLoop[i][0] - botLoop[i][0]) * t;
      const ly = botLoop[i][1] + (topLoop[i][1] - botLoop[i][1]) * t;
      const ox = lx * ca - ly * sa;
      const oy = lx * sa + ly * ca;
      oRing[i] = pushV(ox, oy, z);
      if (hollow) {
        const len = Math.hypot(ox, oy) || 1;
        const rIn = Math.max(0.8, len - wall);
        iRing[i] = pushV((ox / len) * rIn, (oy / len) * rIn, z);
      }
    }
    outerRings.push(oRing);
    if (hollow) innerRings.push(iRing);
  }

  for (let k = 0; k < K; k++) {
    const rA = outerRings[k],
      rB = outerRings[k + 1];
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      tri(rA[i], rA[j], rB[j]);
      tri(rA[i], rB[j], rB[i]);
    }
    if (hollow) {
      const iA = innerRings[k],
        iB = innerRings[k + 1];
      for (let i = 0; i < N; i++) {
        const j = (i + 1) % N;
        tri(iA[i], iB[j], iA[j]);
        tri(iA[i], iB[i], iB[j]);
      }
    }
  }

  const oBot = outerRings[0],
    oTop = outerRings[K];
  if (hollow) {
    const iBot = innerRings[0],
      iTop = innerRings[K];
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      // Bottom annular cap (-Z)
      tri(oBot[i], iBot[j], oBot[j]);
      tri(oBot[i], iBot[i], iBot[j]);
      // Top annular cap (+Z)
      tri(oTop[i], oTop[j], iTop[j]);
      tri(oTop[i], iTop[j], iTop[i]);
    }
  } else {
    const cBot = pushV(0, 0, 0);
    const cTop = pushV(0, 0, h);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      tri(cBot, oBot[j], oBot[i]);
      tri(cTop, oTop[i], oTop[j]);
    }
  }

  return packVerticesFaces(verts, faces, { color, name });
}

// ---------------------------------------------------------------------------
// 3. Curved Pipe / Sweep (Rotation-Minimizing Frames, solid or hollow)
// ---------------------------------------------------------------------------

function buildPipePath(preset, radiusMm, lengthMm, customPts, pathSteps) {
  if (Array.isArray(customPts) && customPts.length >= 2) {
    const vecs = customPts.map((p) => new Vector3(p[0], p[1], p[2]));
    return new CatmullRomCurve3(vecs).getPoints(pathSteps);
  }
  const R = radiusMm;
  const L = lengthMm;
  const pts = [];
  if (preset === "ubend180") {
    const lead = 10;
    const nLead = 4;
    const nArc = Math.max(16, pathSteps - nLead * 2);
    for (let i = 0; i < nLead; i++) {
      pts.push(new Vector3(0, 0, (i / nLead) * lead));
    }
    for (let i = 0; i <= nArc; i++) {
      const a = (i / nArc) * Math.PI;
      pts.push(new Vector3(R - R * Math.cos(a), 0, lead + R * Math.sin(a)));
    }
    for (let i = 1; i <= nLead; i++) {
      pts.push(new Vector3(2 * R, 0, lead - (i / nLead) * lead));
    }
    return pts;
  }
  if (preset === "scurve") {
    const curve = new CatmullRomCurve3([
      new Vector3(0, 0, 0),
      new Vector3(0, 0, L * 0.25),
      new Vector3(R, 0, L * 0.75),
      new Vector3(R, 0, L),
    ]);
    return curve.getPoints(pathSteps);
  }
  if (preset === "handle") {
    const curve = new CatmullRomCurve3([
      new Vector3(-L * 0.5, 0, 0),
      new Vector3(-L * 0.42, 0, R * 0.8),
      new Vector3(0, 0, R),
      new Vector3(L * 0.42, 0, R * 0.8),
      new Vector3(L * 0.5, 0, 0),
    ]);
    return curve.getPoints(pathSteps);
  }
  if (preset === "coil") {
    const n = Math.max(48, pathSteps * 2);
    const turns = 1.5;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const a = t * turns * 2 * Math.PI;
      pts.push(new Vector3(R * Math.cos(a), R * Math.sin(a), t * L));
    }
    return pts;
  }
  // Default: "elbow90"
  const lead = 10;
  const nLead = 4;
  const nArc = Math.max(12, pathSteps - nLead * 2);
  for (let i = 0; i < nLead; i++) {
    pts.push(new Vector3(0, 0, (i / nLead) * lead));
  }
  for (let i = 0; i <= nArc; i++) {
    const a = (i / nArc) * (Math.PI * 0.5);
    pts.push(new Vector3(R - R * Math.cos(a), 0, lead + R * Math.sin(a)));
  }
  for (let i = 1; i <= nLead; i++) {
    pts.push(new Vector3(R + (i / nLead) * lead, 0, lead + R));
  }
  return pts;
}

function parallelTransportFrames(pts) {
  const M = pts.length;
  const T = new Array(M);
  const N = new Array(M);
  const B = new Array(M);
  for (let k = 0; k < M; k++) {
    const prev = pts[Math.max(0, k - 1)];
    const next = pts[Math.min(M - 1, k + 1)];
    T[k] = new Vector3().subVectors(next, prev).normalize();
  }
  // Seed initial normal perpendicular to T[0]
  const ref = Math.abs(T[0].y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  N[0] = new Vector3().crossVectors(ref, T[0]).normalize();
  B[0] = new Vector3().crossVectors(T[0], N[0]).normalize();
  for (let k = 1; k < M; k++) {
    const axis = new Vector3().crossVectors(T[k - 1], T[k]);
    const sinA = axis.length();
    if (sinA > 1e-6) {
      axis.divideScalar(sinA);
      const ang = Math.acos(clamp(T[k - 1].dot(T[k]), -1, 1));
      N[k] = N[k - 1].clone().applyAxisAngle(axis, ang).normalize();
    } else {
      N[k] = N[k - 1].clone();
    }
    B[k] = new Vector3().crossVectors(T[k], N[k]).normalize();
  }
  return { T, N, B };
}

export function createPipeSolid({
  pathPreset = "elbow90",
  profile = "circle",
  outerDia = 20,
  wallMm = 2.5,
  radiusMm = 28,
  lengthMm = 50,
  customPts = null,
  segments = 32,
  pathSteps = 36,
  color = "#54b8df",
  name = "Pipe",
} = {}) {
  const od = Number(outerDia);
  const wall = Number(wallMm) || 0;
  const R = Number(radiusMm);
  const L = Number(lengthMm);
  if (!Number.isFinite(od) || od < 4 || od > 100) {
    throw Error("Outer diameter must be between 4 and 100 mm.");
  }
  if (!Number.isFinite(wall) || (wall !== 0 && (wall < 0.8 || wall > od * 0.42))) {
    throw Error("Wall must be 0 (solid) or between 0.8 mm and 42% of Outer Ø.");
  }
  if (!Number.isFinite(R) || R < od * 0.65 || R > 120) {
    throw Error(
      `Bend radius must be between ${(od * 0.65).toFixed(1)} and 120 mm to prevent kinking.`,
    );
  }
  if (!Number.isFinite(L) || L < 15 || L > 220) {
    throw Error("Length must be between 15 and 220 mm.");
  }

  const pts = buildPipePath(pathPreset, R, L, customPts, pathSteps);
  const { N: Ns, B: Bs } = parallelTransportFrames(pts);
  const seg = Math.round(clamp(Number(segments) || 32, 12, 64));
  const outerLoop = profileLoop(profile, od, od, seg);
  const hollow = wall > 0;
  const innerScale = hollow ? (od - 2 * wall) / od : 0;

  const verts = [];
  const faces = [];
  const pushV = (x, y, z) => {
    verts.push(x, y, z);
    return verts.length / 3 - 1;
  };
  const tri = (a, b, c) => faces.push(a, b, c);

  const outerRings = [];
  const innerRings = [];
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k],
      n = Ns[k],
      b = Bs[k];
    const oRing = new Array(seg);
    const iRing = hollow ? new Array(seg) : null;
    for (let i = 0; i < seg; i++) {
      const [lx, ly] = outerLoop[i];
      oRing[i] = pushV(
        p.x + lx * n.x + ly * b.x,
        p.y + lx * n.y + ly * b.y,
        p.z + lx * n.z + ly * b.z,
      );
      if (hollow) {
        const ix = lx * innerScale,
          iy = ly * innerScale;
        iRing[i] = pushV(
          p.x + ix * n.x + iy * b.x,
          p.y + ix * n.y + iy * b.y,
          p.z + ix * n.z + iy * b.z,
        );
      }
    }
    outerRings.push(oRing);
    if (hollow) innerRings.push(iRing);
  }

  for (let k = 0; k < pts.length - 1; k++) {
    const rA = outerRings[k],
      rB = outerRings[k + 1];
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      tri(rA[i], rA[j], rB[j]);
      tri(rA[i], rB[j], rB[i]);
    }
    if (hollow) {
      const iA = innerRings[k],
        iB = innerRings[k + 1];
      for (let i = 0; i < seg; i++) {
        const j = (i + 1) % seg;
        tri(iA[i], iB[j], iA[j]);
        tri(iA[i], iB[i], iB[j]);
      }
    }
  }

  const o0 = outerRings[0],
    oE = outerRings[pts.length - 1];
  if (hollow) {
    const i0 = innerRings[0],
      iE = innerRings[pts.length - 1];
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      tri(o0[i], i0[j], o0[j]);
      tri(o0[i], i0[i], i0[j]);
      tri(oE[i], oE[j], iE[j]);
      tri(oE[i], iE[j], iE[i]);
    }
  } else {
    const p0 = pts[0],
      pE = pts[pts.length - 1];
    const c0 = pushV(p0.x, p0.y, p0.z);
    const cE = pushV(pE.x, pE.y, pE.z);
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      tri(c0, o0[j], o0[i]);
      tri(cE, oE[i], oE[j]);
    }
  }

  return packVerticesFaces(verts, faces, { color, name });
}

// ---------------------------------------------------------------------------
// 4. Cylindrical / Curved Surface Wrap (Vector/.ttf Text & Motif Images)
// ---------------------------------------------------------------------------

function sampleBilinear(gray, w, h, u, v) {
  const fx = clamp(u * (w - 1), 0, w - 1);
  const fy = clamp(v * (h - 1), 0, h - 1);
  const x0 = Math.floor(fx),
    y0 = Math.floor(fy);
  const x1 = Math.min(w - 1, x0 + 1),
    y1 = Math.min(h - 1, y0 + 1);
  const tx = fx - x0,
    ty = fy - y0;
  const g00 = gray[y0 * w + x0],
    g10 = gray[y0 * w + x1],
    g01 = gray[y1 * w + x0],
    g11 = gray[y1 * w + x1];
  const top = g00 + (g10 - g00) * tx;
  const bot = g01 + (g11 - g01) * tx;
  return (top + (bot - top) * ty) / 255;
}

export function createCylindricalWrapSolid(
  kernel,
  {
    mode = "text",
    effect = "emboss",
    cylDia = 54,
    cylHeight = 50,
    wallMm = 3,
    depthMm = 1.6,
    text = "OMEGA",
    font = "sans",
    fontSize = 12,
    gray = null,
    imgW = 0,
    imgH = 0,
    arcDeg = 180,
    includeBase = true,
    color = "#e0a96d",
    name = "CylWrap",
  } = {},
) {
  const dia = Number(cylDia),
    ch = Number(cylHeight),
    wall = Number(wallMm) || 0,
    depth = Number(depthMm);
  if (!Number.isFinite(dia) || dia < 16 || dia > 200) {
    throw Error("Cylinder diameter must be between 16 and 200 mm.");
  }
  if (!Number.isFinite(ch) || ch < 10 || ch > 200) {
    throw Error("Cylinder height must be between 10 and 200 mm.");
  }
  if (!Number.isFinite(depth) || depth < 0.4 || depth > 6) {
    throw Error("Wrap depth must be between 0.4 and 6 mm.");
  }
  const R = dia * 0.5;
  if (wall !== 0 && (!Number.isFinite(wall) || wall < 1.2 || wall > R - 2)) {
    throw Error("Wall must be 0 (solid) or between 1.2 mm and radius - 2 mm.");
  }
  if (effect === "deboss" && wall > 0 && depth >= wall - 0.4) {
    throw Error("Deboss depth must be at least 0.4 mm less than cylinder wall thickness.");
  }

  if (mode === "image") {
    if (!gray || !imgW || !imgH || gray.length !== imgW * imgH) {
      throw Error("Choose a PNG, JPG, or WebP motif image first.");
    }
    const nt = 120;
    const nz = 64;
    const arcRad = (clamp(Number(arcDeg) || 180, 30, 360) * Math.PI) / 180;
    const hollow = wall > 0;
    const rIn = hollow ? Math.max(2, R - wall) : 0;

    const verts = [];
    const faces = [];
    const pushV = (x, y, z) => {
      verts.push(x, y, z);
      return verts.length / 3 - 1;
    };
    const tri = (a, b, c) => faces.push(a, b, c);

    const outerRings = [];
    const innerRings = [];
    for (let k = 0; k <= nz; k++) {
      const vt = k / nz; // 0 = bottom, 1 = top
      const z = vt * ch;
      const inBandZ = vt >= 0.1 && vt <= 0.9;
      const imgV = 1 - (vt - 0.1) / 0.8;
      const oRing = new Array(nt);
      const iRing = hollow ? new Array(nt) : null;
      for (let i = 0; i < nt; i++) {
        const theta = (i / nt) * 2 * Math.PI - Math.PI; // [-pi, pi), 0 at front (-Y)
        let rOut = R;
        if (inBandZ && Math.abs(theta) <= arcRad * 0.5) {
          const imgU = theta / arcRad + 0.5;
          const lum = sampleBilinear(gray, imgW, imgH, imgU, imgV);
          rOut = effect === "emboss" ? R + lum * depth : R - lum * depth;
        }
        const st = Math.sin(theta),
          ct = Math.cos(theta);
        oRing[i] = pushV(rOut * st, -rOut * ct, z);
        if (hollow) iRing[i] = pushV(rIn * st, -rIn * ct, z);
      }
      outerRings.push(oRing);
      if (hollow) innerRings.push(iRing);
    }

    for (let k = 0; k < nz; k++) {
      const rA = outerRings[k],
        rB = outerRings[k + 1];
      for (let i = 0; i < nt; i++) {
        const j = (i + 1) % nt;
        tri(rA[i], rA[j], rB[j]);
        tri(rA[i], rB[j], rB[i]);
      }
      if (hollow) {
        const iA = innerRings[k],
          iB = innerRings[k + 1];
        for (let i = 0; i < nt; i++) {
          const j = (i + 1) % nt;
          tri(iA[i], iB[j], iA[j]);
          tri(iA[i], iB[i], iB[j]);
        }
      }
    }

    const oBot = outerRings[0],
      oTop = outerRings[nz];
    if (hollow) {
      const iBot = innerRings[0],
        iTop = innerRings[nz];
      for (let i = 0; i < nt; i++) {
        const j = (i + 1) % nt;
        tri(oBot[i], iBot[j], oBot[j]);
        tri(oBot[i], iBot[i], iBot[j]);
        tri(oTop[i], oTop[j], iTop[j]);
        tri(oTop[i], iTop[j], iTop[i]);
      }
    } else {
      const cBot = pushV(0, 0, 0);
      const cTop = pushV(0, 0, ch);
      for (let i = 0; i < nt; i++) {
        const j = (i + 1) % nt;
        tri(cBot, oBot[j], oBot[i]);
        tri(cTop, oTop[i], oTop[j]);
      }
    }
    return packVerticesFaces(verts, faces, { color, name });
  }

  // Vector / TTF text wrap onto cylinder
  const clean = String(text || "").trim().slice(0, 32);
  if (!clean) throw Error("Enter text to wrap around the cylinder.");
  const fontObj =
    typeof font === "object" && typeof font?.getGlyph === "function"
      ? font
      : getBuiltinFont(font);
  const fSize = clamp(Number(fontSize) || 12, 4, Math.max(6, ch * 0.75));
  const scale = fSize / (fontObj.ascender || fontObj.unitsPerEm * 0.75);

  const glyphs = [];
  let totalAdv = 0;
  for (const c of clean) {
    const g = fontObj.getGlyph(c);
    glyphs.push({ g, x: totalAdv });
    totalAdv += g.adv || Math.round(fontObj.unitsPerEm * 0.5);
  }
  const startX = -totalAdv * scale * 0.5;
  const maxWrapW = Math.PI * dia * 0.94;
  const fitK = totalAdv * scale > maxWrapW ? maxWrapW / (totalAdv * scale) : 1;
  const embed = 0.8;
  const owned = [];
  try {
    const wrappedGlyphs = [];
    for (const { g, x } of glyphs) {
      if (!g?.contours?.length) continue;
      const ox = (startX + x * scale) * fitK;
      const oy = -fSize * fitK * 0.45;
      const polys = g.contours
        .map((ct) =>
          contourToPoly(ct, scale * fitK, ox, oy, 6).map((p) => [p.x, p.y]),
        )
        .filter((p) => p.length >= 3);
      if (!polys.length) continue;
      let cs = new kernel.CrossSection(
        polys.map((p) => p.slice().reverse()),
        "EvenOdd",
      );
      if (cs.isEmpty()) {
        cs.delete();
        cs = new kernel.CrossSection(polys, "EvenOdd");
      }
      if (cs.isEmpty()) {
        cs.delete();
        continue;
      }
      const flat = cs.extrude(depth + embed);
      cs.delete();
      const refined = flat.refineToLength(1.6);
      flat.delete();
      const warped = refined.warp((v) => {
        const vx = v[0],
          vy = v[1],
          vz = v[2];
        const th = vx / R;
        const rad = effect === "emboss" ? R - embed + vz : R - depth + vz;
        v[0] = rad * Math.sin(th);
        v[1] = -rad * Math.cos(th);
        v[2] = vy + ch * 0.5;
      });
      refined.delete();
      owned.push(warped);
      wrappedGlyphs.push(warped);
    }
    if (!wrappedGlyphs.length) {
      throw Error("No printable vector glyphs found for that text.");
    }
    const band =
      wrappedGlyphs.length === 1
        ? wrappedGlyphs[0]
        : kernel.Manifold.union(wrappedGlyphs);
    if (wrappedGlyphs.length > 1) owned.push(band);

    if (!includeBase) {
      return packManifoldSolid(band, { color, name: name || "Wrap: " + clean });
    }
    const outerCyl = kernel.Manifold.cylinder(ch, R, R, 72);
    owned.push(outerCyl);
    let base = outerCyl;
    if (wall > 0) {
      const innerRaw = kernel.Manifold.cylinder(ch + 2, R - wall, R - wall, 72);
      const inner = innerRaw.translate([0, 0, -1]);
      innerRaw.delete();
      owned.push(inner);
      base = outerCyl.subtract(inner);
      owned.push(base);
    }
    const result = effect === "emboss" ? base.add(band) : base.subtract(band);
    owned.push(result);
    return packManifoldSolid(result, {
      color,
      name: name || (effect === "emboss" ? "Emboss: " : "Deboss: ") + clean,
    });
  } finally {
    for (const obj of owned) obj?.delete?.();
  }
}
