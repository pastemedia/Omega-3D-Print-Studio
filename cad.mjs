import { Vector3, Box3, CatmullRomCurve3 } from "three";
import { part, packMesh, valid, mesh } from "./model.mjs";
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
    ...(meta.cadRecipe ? { cadRecipe: meta.cadRecipe } : {}),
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
    ...(meta.cadRecipe ? { cadRecipe: meta.cadRecipe } : {}),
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
      [0, 0, 0],
      [45, 0, 0],
      [45, 8, 2],
      [16, 8, 0],
      [8, 16, 0],
      [8, 40, 2],
      [0, 40, 0],
    ],
  },
  shaft: {
    label: "Stepped Shaft (Revolve)",
    mode: "revolve",
    points: [
      [0, 0, 0],
      [16, 0, 0],
      [16, 8, 1],
      [10, 8, 2],
      [10, 24, 1],
      [6, 24, 1],
      [6, 36, 0],
      [0, 36, 0],
    ],
  },
  pulley: {
    label: "V-Belt Pulley (Revolve)",
    mode: "revolve",
    points: [
      [4, 0, 0],
      [22, 0, 0],
      [22, 3, 0],
      [15, 7, 1],
      [15, 11, 1],
      [22, 15, 0],
      [22, 18, 0],
      [4, 18, 0],
    ],
  },
  goblet: {
    label: "Goblet / Trophy (Revolve)",
    mode: "revolve",
    points: [
      [0, 0, 0],
      [22, 0, 0],
      [22, 4, 1],
      [6, 7, 2],
      [5, 22, 2],
      [10, 26, 2],
      [24, 38, 2],
      [26, 56, 0],
      [22, 56, 0],
      [20, 39, 2],
      [8, 29, 2],
      [0, 29, 0],
    ],
  },
  cam: {
    label: "Cam Lobe (Extrude)",
    mode: "extrude",
    points: [
      [0, -14, 4],
      [14, -12, 4],
      [22, 0, 5],
      [14, 12, 4],
      [4, 14, 2],
      [-6, 30, 3],
      [-14, 28, 3],
      [-14, -10, 4],
    ],
  },
};

export function expandFilletedProfile(points, arcSegs = 6) {
  const n = points.length;
  if (n < 3) return points.map((p) => [Number(p[0]), Number(p[1])]);
  const out = [];
  const push = (x, y) => {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(x - prev[0], y - prev[1]) >= 0.03) out.push([x, y]);
  };
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];
    const r = Number(curr[2]) || 0;
    if (r <= 0.05) {
      push(Number(curr[0]), Number(curr[1]));
      continue;
    }
    const ux0 = prev[0] - curr[0],
      uy0 = prev[1] - curr[1];
    const vx0 = next[0] - curr[0],
      vy0 = next[1] - curr[1];
    const lenA = Math.hypot(ux0, uy0);
    const lenB = Math.hypot(vx0, vy0);
    if (lenA < 0.1 || lenB < 0.1) {
      push(Number(curr[0]), Number(curr[1]));
      continue;
    }
    const ux = ux0 / lenA,
      uy = uy0 / lenA;
    const vx = vx0 / lenB,
      vy = vy0 / lenB;
    const cosA = clamp(ux * vx + uy * vy, -0.9999, 0.9999);
    const halfAngle = Math.acos(cosA) * 0.5;
    if (halfAngle < 0.04 || halfAngle > Math.PI * 0.49) {
      push(Number(curr[0]), Number(curr[1]));
      continue;
    }
    const tanH = Math.tan(halfAngle);
    const sinH = Math.sin(halfAngle);
    const d = Math.min(r / tanH, lenA * 0.45, lenB * 0.45);
    const rEff = d * tanH;
    const p1x = curr[0] + ux * d,
      p1y = curr[1] + uy * d;
    const p2x = curr[0] + vx * d,
      p2y = curr[1] + vy * d;
    const bx0 = ux + vx,
      by0 = uy + vy;
    const blen = Math.hypot(bx0, by0);
    if (blen < 1e-6) {
      push(Number(curr[0]), Number(curr[1]));
      continue;
    }
    const cx = curr[0] + (bx0 / blen) * (rEff / sinH);
    const cy = curr[1] + (by0 / blen) * (rEff / sinH);
    const a1 = Math.atan2(p1y - cy, p1x - cx);
    const a2 = Math.atan2(p2y - cy, p2x - cx);
    let delta = a2 - a1;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    for (let s = 0; s <= arcSegs; s++) {
      const a = a1 + (delta * s) / arcSegs;
      push(cx + rEff * Math.cos(a), cy + rEff * Math.sin(a));
    }
  }
  if (
    out.length > 2 &&
    Math.hypot(
      out[0][0] - out[out.length - 1][0],
      out[0][1] - out[out.length - 1][1],
    ) < 0.03
  ) {
    out.pop();
  }
  return out;
}

export function solveSketchConstraints(points, constraints = [], iterations = 40) {
  const pts = points.map((p) => [
    Number(p[0]) || 0,
    Number(p[1]) || 0,
    Math.max(0, Number(p[2]) || 0),
  ]);
  if (!Array.isArray(constraints) || !constraints.length || !pts.length) {
    return { points: pts, residual: 0, converged: true };
  }
  const n = pts.length;
  const fixedSet = new Set();
  for (const c of constraints) {
    if (c?.type === "fixed" && Number.isInteger(c.a) && c.a >= 0 && c.a < n) {
      fixedSet.add(c.a);
    }
  }
  const move = (idx, dx, dy) => {
    if (fixedSet.has(idx)) return;
    pts[idx][0] += dx;
    pts[idx][1] += dy;
  };
  let maxErr = 0;
  const sweeps = Math.max(1, Math.min(200, Math.round(iterations)));
  for (let it = 0; it < sweeps; it++) {
    maxErr = 0;
    for (const c of constraints) {
      if (!c) continue;
      if (c.type === "fixed") {
        if (c.a >= 0 && c.a < n) {
          pts[c.a][0] = Number(c.x) || 0;
          pts[c.a][1] = Number(c.y) || 0;
        }
      } else if (c.type === "horizontal") {
        if (c.a >= 0 && c.a < n && c.b >= 0 && c.b < n && c.a !== c.b) {
          const dy = pts[c.b][1] - pts[c.a][1];
          maxErr = Math.max(maxErr, Math.abs(dy));
          const fa = fixedSet.has(c.a),
            fb = fixedSet.has(c.b);
          if (fa && !fb) move(c.b, 0, -dy);
          else if (fb && !fa) move(c.a, 0, dy);
          else {
            move(c.a, 0, dy * 0.5);
            move(c.b, 0, -dy * 0.5);
          }
        }
      } else if (c.type === "vertical") {
        if (c.a >= 0 && c.a < n && c.b >= 0 && c.b < n && c.a !== c.b) {
          const dx = pts[c.b][0] - pts[c.a][0];
          maxErr = Math.max(maxErr, Math.abs(dx));
          const fa = fixedSet.has(c.a),
            fb = fixedSet.has(c.b);
          if (fa && !fb) move(c.b, -dx, 0);
          else if (fb && !fa) move(c.a, dx, 0);
          else {
            move(c.a, dx * 0.5, 0);
            move(c.b, -dx * 0.5, 0);
          }
        }
      } else if (c.type === "length") {
        const target = Number(c.value);
        if (
          Number.isFinite(target) &&
          target > 0 &&
          c.a >= 0 &&
          c.a < n &&
          c.b >= 0 &&
          c.b < n &&
          c.a !== c.b
        ) {
          const dx = pts[c.b][0] - pts[c.a][0];
          const dy = pts[c.b][1] - pts[c.a][1];
          const len = Math.hypot(dx, dy) || 1e-6;
          const err = len - target;
          maxErr = Math.max(maxErr, Math.abs(err));
          const ux = dx / len,
            uy = dy / len;
          const fa = fixedSet.has(c.a),
            fb = fixedSet.has(c.b);
          if (fa && !fb) move(c.b, -ux * err, -uy * err);
          else if (fb && !fa) move(c.a, ux * err, uy * err);
          else {
            move(c.a, ux * err * 0.5, uy * err * 0.5);
            move(c.b, -ux * err * 0.5, -uy * err * 0.5);
          }
        }
      } else if (c.type === "equal") {
        const ok = [c.a1, c.b1, c.a2, c.b2].every(
          (idx) => Number.isInteger(idx) && idx >= 0 && idx < n,
        );
        if (ok && c.a1 !== c.b1 && c.a2 !== c.b2) {
          const dx1 = pts[c.b1][0] - pts[c.a1][0],
            dy1 = pts[c.b1][1] - pts[c.a1][1];
          const dx2 = pts[c.b2][0] - pts[c.a2][0],
            dy2 = pts[c.b2][1] - pts[c.a2][1];
          const l1 = Math.hypot(dx1, dy1) || 1e-6;
          const l2 = Math.hypot(dx2, dy2) || 1e-6;
          const avg = (l1 + l2) * 0.5;
          maxErr = Math.max(maxErr, Math.abs(l1 - l2));
          const e1 = l1 - avg,
            e2 = l2 - avg;
          const u1x = dx1 / l1,
            u1y = dy1 / l1;
          const u2x = dx2 / l2,
            u2y = dy2 / l2;
          move(c.a1, u1x * e1 * 0.5, u1y * e1 * 0.5);
          move(c.b1, -u1x * e1 * 0.5, -u1y * e1 * 0.5);
          move(c.a2, u2x * e2 * 0.5, u2y * e2 * 0.5);
          move(c.b2, -u2x * e2 * 0.5, -u2y * e2 * 0.5);
        }
      } else if (c.type === "symmetricX") {
        if (c.a >= 0 && c.a < n && c.b >= 0 && c.b < n && c.a !== c.b) {
          const tx = (pts[c.a][0] - pts[c.b][0]) * 0.5;
          const ty = (pts[c.a][1] + pts[c.b][1]) * 0.5;
          maxErr = Math.max(
            maxErr,
            Math.hypot(pts[c.a][0] - tx, pts[c.a][1] - ty),
            Math.hypot(pts[c.b][0] + tx, pts[c.b][1] - ty),
          );
          if (!fixedSet.has(c.a)) {
            pts[c.a][0] = tx;
            pts[c.a][1] = ty;
          }
          if (!fixedSet.has(c.b)) {
            pts[c.b][0] = fixedSet.has(c.a) ? -pts[c.a][0] : -tx;
            pts[c.b][1] = fixedSet.has(c.a) ? pts[c.a][1] : ty;
          }
        }
      }
    }
    if (maxErr < 0.001) break;
  }
  return {
    points: pts.map(([x, y, r]) => [round3(x), round3(y), round3(r)]),
    residual: Math.round(maxErr * 10000) / 10000,
    converged: maxErr < 0.01,
  };
}

export function createSketchSolid(
  kernel,
  {
    points = [],
    constraints = [],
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
  const solved =
    Array.isArray(constraints) && constraints.length
      ? solveSketchConstraints(points, constraints, 40).points
      : points;
  const clean = [];
  for (const pt of solved) {
    const x = Number(pt[0]),
      y = Number(pt[1]),
      r = Math.max(0, Number(pt[2]) || 0);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const prev = clean[clean.length - 1];
    if (!prev || Math.hypot(x - prev[0], y - prev[1]) >= 0.05) {
      clean.push([x, y, r]);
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

  let poly = expandFilletedProfile(clean, 6);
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
      cadRecipe: {
        type: "sketch",
        mode,
        points: clean.map(([x, y, r]) => [round3(x), round3(y), round3(r)]),
        ...(Array.isArray(constraints) && constraints.length
          ? { constraints }
          : {}),
        heightMm: Number(heightMm) || 12,
        twistDeg: Number(twistDeg) || 0,
        scaleTop: Number(scaleTop) || 1,
        revolveDeg: Number(revolveDeg) || 360,
        segments: Number(segments) || 48,
      },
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

  return packVerticesFaces(verts, faces, {
    color,
    name,
    cadRecipe: {
      type: "loft",
      bottomShape,
      bottomW: bw,
      bottomD: bd,
      topShape,
      topW: tw,
      topD: td,
      heightMm: h,
      twistDeg: Number(twistDeg) || 0,
      wallMm: wall,
    },
  });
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

  return packVerticesFaces(verts, faces, {
    color,
    name,
    cadRecipe: {
      type: "pipe",
      pathPreset,
      profile,
      outerDia: od,
      wallMm: wall,
      radiusMm: R,
      lengthMm: L,
    },
  });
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

    const textRecipe = {
      type: "wrap",
      mode: "text",
      effect,
      cylDia: dia,
      cylHeight: ch,
      wallMm: wall,
      depthMm: depth,
      text: clean,
      font,
      fontSize: Number(fontSize) || 12,
      includeBase,
    };
    if (!includeBase) {
      return packManifoldSolid(band, {
        color,
        name: name || "Wrap: " + clean,
        cadRecipe: textRecipe,
      });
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
      cadRecipe: textRecipe,
    });
  } finally {
    for (const obj of owned) obj?.delete?.();
  }
}

// ---------------------------------------------------------------------------
// 5. Assembly Mates (Concentric, Stack, Flush, Pitch-Matched Gear Mesh)
// ---------------------------------------------------------------------------

export function mateParts(source, target, mode, clearance = 0) {
  const clr = Number.isFinite(Number(clearance)) ? Number(clearance) : 0;
  const sObj = mesh(source);
  const tObj = mesh(target);
  sObj.updateMatrixWorld(true);
  tObj.updateMatrixWorld(true);
  const sBox = new Box3().setFromObject(sObj, true);
  const tBox = new Box3().setFromObject(tObj, true);
  const sSize = sBox.getSize(new Vector3());
  sObj.geometry.dispose();
  sObj.material.dispose();
  tObj.geometry.dispose();
  tObj.material.dispose();

  if (mode === "concentric") {
    return { x: round3(target.x), y: round3(target.y) };
  }
  if (mode === "stackTop") {
    return { z: round3(tBox.max.z + clr) };
  }
  if (mode === "flushX") {
    return { x: round3(tBox.max.x + sSize.x * 0.5 + clr) };
  }
  if (mode === "flushY") {
    return { y: round3(tBox.max.y + sSize.y * 0.5 + clr) };
  }
  if (mode === "gearMesh") {
    if (source.kind !== "Gear" || target.kind !== "Gear") {
      throw Error("Gear Mesh requires both the selected part and target part to be Gears.");
    }
    const rp1 = (target.w * 0.5) * (target.teeth / (target.teeth + 2));
    const rp2 = (source.w * 0.5) * (source.teeth / (source.teeth + 2));
    return {
      x: round3(target.x + rp1 + rp2 + clr),
      y: round3(target.y),
      z: round3(target.z),
      angle: round3((target.angle || 0) + 180 / source.teeth),
    };
  }
  throw Error("Unknown mate mode: " + mode);
}

// ---------------------------------------------------------------------------
// 6. Automated 3D Print Calibration Test-Plate Generator
// ---------------------------------------------------------------------------

function buildLabelSolid(kernel, owned, text, heightMm, depthMm, x, y, z) {
  const fontData = getBuiltinFont("sans");
  const scale = heightMm / (fontData.ascender || fontData.unitsPerEm * 0.72);
  let cursor = 0;
  const pieces = [];
  for (const ch of String(text)) {
    const g = fontData.getGlyph(ch) || fontData.getGlyph(ch.toUpperCase());
    if (g?.contours?.length) {
      const polys = g.contours
        .map((c) => contourToPoly(c, scale, cursor, 0, 4).map((p) => [p.x, p.y]))
        .filter((p) => p.length >= 3);
      if (polys.length) {
        let cs = new kernel.CrossSection(
          polys.map((p) => p.slice().reverse()),
          "EvenOdd",
        );
        if (cs.isEmpty()) {
          cs.delete();
          cs = new kernel.CrossSection(polys, "EvenOdd");
        }
        if (!cs.isEmpty()) {
          const ext = cs.extrude(depthMm);
          owned.push(ext);
          pieces.push(ext);
        }
        cs.delete();
      }
    }
    cursor += (g?.adv || Math.round(fontData.unitsPerEm * 0.55)) * scale;
  }
  if (!pieces.length) return null;
  const joined =
    pieces.length === 1 ? pieces[0] : kernel.Manifold.union(pieces);
  if (pieces.length > 1) owned.push(joined);
  const bb = joined.boundingBox();
  const cx = (bb.min[0] + bb.max[0]) * 0.5;
  const cy = (bb.min[1] + bb.max[1]) * 0.5;
  const placed = joined.translate([x - cx, y - cy, z - bb.min[2]]);
  owned.push(placed);
  return placed;
}

export function createCalibrationParts(kernel, type = "tolerance") {
  const owned = [];
  try {
    if (type === "tolerance") {
      const baseRaw = kernel.Manifold.cube([84, 24, 8], true);
      const base = baseRaw.translate([0, 0, 4]);
      baseRaw.delete();
      owned.push(base);

      const gaps = [0.1, 0.15, 0.2, 0.25, 0.3, 0.4];
      const cutouts = [];
      const labels = [];
      gaps.forEach((gap, idx) => {
        const x = -32.5 + idx * 13;
        const r = (8 + gap) * 0.5 / Math.cos(Math.PI / 64);
        const cylRaw = kernel.Manifold.cylinder(12, r, r, 64);
        const cyl = cylRaw.translate([x, -2.5, -2]);
        cylRaw.delete();
        owned.push(cyl);
        cutouts.push(cyl);
        const lbl = buildLabelSolid(
          kernel,
          owned,
          gap.toFixed(2).slice(1),
          4.2,
          1.0,
          x,
          7.5,
          7.8,
        );
        if (lbl) labels.push(lbl);
      });
      const drilled = base.subtract(kernel.Manifold.union(cutouts));
      owned.push(drilled);
      const gauge = labels.length
        ? drilled.add(kernel.Manifold.union(labels))
        : drilled;
      owned.push(gauge);

      // Matching Ø8.00 mm test pin with knurled/wide handle cap
      const shaft = kernel.Manifold.cylinder(16, 4.0 / Math.cos(Math.PI / 64), 4.0 / Math.cos(Math.PI / 64), 64);
      const capRaw = kernel.Manifold.cylinder(4, 6.5, 6.5, 32);
      const cap = capRaw.translate([0, 0, 0]);
      capRaw.delete();
      const shaftUp = shaft.translate([0, 0, 3.8]);
      shaft.delete();
      owned.push(cap, shaftUp);
      const pin = cap.add(shaftUp);
      owned.push(pin);

      const barPart = packManifoldSolid(gauge, {
        color: "#6ad1c2",
        name: "Clearance Gauge",
      });
      const pinPart = packManifoldSolid(pin, {
        color: "#f4b961",
        name: "Test Pin 8mm",
      });
      pinPart.y = 24;
      return [barPart, pinPart];
    }

    if (type === "xycross") {
      const armXRaw = kernel.Manifold.cube([100, 14, 6], true);
      const armYRaw = kernel.Manifold.cube([14, 100, 6], true);
      const armX = armXRaw.translate([0, 0, 3]);
      const armY = armYRaw.translate([0, 0, 3]);
      armXRaw.delete();
      armYRaw.delete();
      owned.push(armX, armY);
      const cross = armX.add(armY);
      owned.push(cross);
      const boreR = 10 / Math.cos(Math.PI / 64);
      const boreRaw = kernel.Manifold.cylinder(10, boreR, boreR, 64);
      const bore = boreRaw.translate([0, 0, -2]);
      boreRaw.delete();
      owned.push(bore);
      const holed = cross.subtract(bore);
      owned.push(holed);
      const lblX = buildLabelSolid(kernel, owned, "X", 7, 1.0, 38, 0, 5.8);
      const lblY = buildLabelSolid(kernel, owned, "Y", 7, 1.0, 0, 38, 5.8);
      const partsToAdd = [lblX, lblY].filter(Boolean);
      const finalCross = partsToAdd.length
        ? holed.add(kernel.Manifold.union(partsToAdd))
        : holed;
      owned.push(finalCross);
      return [
        packManifoldSolid(finalCross, {
          color: "#54b8df",
          name: "XY Cross 100mm",
        }),
      ];
    }

    if (type === "overhang") {
      const shapes = [];
      const baseRaw = kernel.Manifold.cube([72, 18, 3], true);
      const base = baseRaw.translate([0, 0, 1.5]);
      baseRaw.delete();
      owned.push(base);
      shapes.push(base);

      // 4 overhang ramps: 35°, 45°, 55°, 65° from vertical
      [35, 45, 55, 65].forEach((deg, idx) => {
        const h = 14;
        const dx = h * Math.tan((deg * Math.PI) / 180);
        const top = Math.max(4, Math.min(20, dx));
        const profile = [
          [0, 0],
          [6, 0],
          [6 + top, h],
          [0, h],
        ];
        const cs = new kernel.CrossSection([profile], "EvenOdd");
        const ext = cs.extrude(6);
        cs.delete();
        // Orient upright so overhang slopes out along +X
        const placed = ext.rotate([90, 0, 0]).translate([-30 + idx * 18, 3, 2.8]);
        ext.delete();
        owned.push(placed);
        shapes.push(placed);
      });

      // Bridge span (20 mm) across back strip
      const p1 = kernel.Manifold.cube([4, 6, 12], true).translate([-12, -5, 8.8]);
      const p2 = kernel.Manifold.cube([4, 6, 12], true).translate([12, -5, 8.8]);
      const span = kernel.Manifold.cube([28, 6, 2.4], true).translate([0, -5, 14.8]);
      owned.push(p1, p2, span);
      shapes.push(p1, p2, span);

      const joined = kernel.Manifold.union(shapes);
      owned.push(joined);
      return [
        packManifoldSolid(joined, {
          color: "#a78bfa",
          name: "Overhang & Bridge",
        }),
      ];
    }

    if (type === "retraction") {
      const baseRaw = kernel.Manifold.cube([44, 16, 3], true);
      const base = baseRaw.translate([0, 0, 1.5]);
      baseRaw.delete();
      const t1 = kernel.Manifold.cylinder(32, 5.0, 1.0, 32).translate([-14, 0, 2.8]);
      const t2 = kernel.Manifold.cylinder(32, 5.0, 1.0, 32).translate([14, 0, 2.8]);
      owned.push(base, t1, t2);
      const joined = kernel.Manifold.union([base, t1, t2]);
      owned.push(joined);
      return [
        packManifoldSolid(joined, {
          color: "#fb7185",
          name: "Retraction Towers",
        }),
      ];
    }

    throw Error("Unknown calibration suite: " + type);
  } finally {
    for (const obj of owned) obj?.delete?.();
  }
}

export function createCalibrationSolid(kernel, type = "tolerance") {
  return createCalibrationParts(kernel, type)[0];
}
