export const materials = {
  PLA: {
    name: "PLA",
    nozzle: 210,
    bed: 60,
    fan: 100,
    retract: 0.8,
    density: 1.24,
    speedMmS: 35,
    costPerKg: 22,
  },
  PETG: {
    name: "PETG",
    nozzle: 240,
    bed: 80,
    fan: 40,
    retract: 1.0,
    density: 1.27,
    speedMmS: 30,
    costPerKg: 25,
  },
  ABS: {
    name: "ABS",
    nozzle: 255,
    bed: 100,
    fan: 20,
    retract: 0.8,
    density: 1.04,
    speedMmS: 32,
    costPerKg: 24,
  },
  TPU: {
    name: "TPU",
    nozzle: 225,
    bed: 50,
    fan: 60,
    retract: 0.4,
    density: 1.21,
    speedMmS: 18,
    costPerKg: 35,
  },
};

// Lowest vertical intersection at each grid point gives bed-accessible undersides.
export function pillars(job) {
  const hits = new Map(),
    pitch = 4;
  for (const { a } of job.triangles)
    for (let i = 0; i < a.length; i += 9) {
      const x = a[i],
        y = a[i + 1],
        z = a[i + 2];
      const ux = a[i + 3] - x,
        uy = a[i + 4] - y,
        uz = a[i + 5] - z;
      const vx = a[i + 6] - x,
        vy = a[i + 7] - y,
        vz = a[i + 8] - z;
      const nz = ux * vy - uy * vx;
      if (nz >= -1e-9) continue;
      const steep = -nz >= Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz);
      const start = (t) => Math.ceil(t / pitch) * pitch;
      for (
        let X = start(Math.min(x, x + ux, x + vx));
        X <= Math.max(x, x + ux, x + vx);
        X += pitch
      )
        for (
          let Y = start(Math.min(y, y + uy, y + vy));
          Y <= Math.max(y, y + uy, y + vy);
          Y += pitch
        ) {
          const u = ((X - x) * vy - (Y - y) * vx) / nz,
            v = (ux * (Y - y) - uy * (X - x)) / nz;
          if (u < -1e-7 || v < -1e-7 || u + v > 1.0000001) continue;
          const h = z + u * uz + v * vz,
            key = X + "," + Y;
          if (!hits.has(key) || hits.get(key).h > h)
            hits.set(key, { X, Y, h, steep });
        }
    }
  const gridPosts = [...hits.values()].filter(
    ({ X, Y, h, steep }) =>
      steep &&
      h > 2 * job.step &&
      Math.abs(X) + 1 < job.bed[0] / 2 &&
      Math.abs(Y) + 1 < job.bed[1] / 2,
  );
  // Floating-island detection: find local Z-minima above bed not already covered by grid posts.
  const islandPosts = [];
  for (const { a } of job.triangles) {
    const verts = new Map();
    const keyOf = (x, y, z) =>
      Math.round(x * 1000) +
      "," +
      Math.round(y * 1000) +
      "," +
      Math.round(z * 1000);
    const getVert = (x, y, z) => {
      const k = keyOf(x, y, z);
      let v = verts.get(k);
      if (!v) {
        v = { x, y, z, minNeighborZ: Infinity, hasDown: false };
        verts.set(k, v);
      }
      return v;
    };
    for (let i = 0; i < a.length; i += 9) {
      const v0 = getVert(a[i], a[i + 1], a[i + 2]);
      const v1 = getVert(a[i + 3], a[i + 4], a[i + 5]);
      const v2 = getVert(a[i + 6], a[i + 7], a[i + 8]);
      const nz =
        (v1.x - v0.x) * (v2.y - v0.y) - (v1.y - v0.y) * (v2.x - v0.x);
      if (nz < -1e-6) {
        v0.hasDown = v1.hasDown = v2.hasDown = true;
      }
      v0.minNeighborZ = Math.min(v0.minNeighborZ, v1.z, v2.z);
      v1.minNeighborZ = Math.min(v1.minNeighborZ, v0.z, v2.z);
      v2.minNeighborZ = Math.min(v2.minNeighborZ, v0.z, v1.z);
    }
    const candidates = [];
    for (const v of verts.values()) {
      if (
        v.hasDown &&
        v.z > 2 * job.step &&
        v.minNeighborZ >= v.z - 1e-4 &&
        Math.abs(v.x) + 1 < job.bed[0] / 2 &&
        Math.abs(v.y) + 1 < job.bed[1] / 2
      ) {
        candidates.push(v);
      }
    }
    candidates.sort((p, q) => p.z - q.z);
    const allExisting = [...gridPosts, ...islandPosts];
    for (const v of candidates) {
      const covered = allExisting.some(
        (p) => Math.hypot(p.X - v.x, p.Y - v.y) < 3.5,
      );
      if (!covered) {
        const post = {
          X: Math.round(v.x * 100) / 100,
          Y: Math.round(v.y * 100) / 100,
          h: v.z,
          steep: true,
          island: true,
        };
        islandPosts.push(post);
        allExisting.push(post);
      }
    }
  }
  return gridPosts.concat(islandPosts);
}

const treeCache = new WeakMap();
export function buildTreeSupports(posts, bed) {
  const clusters = [];
  for (const p of posts) {
    let best = null,
      bestD = 16;
    for (const c of clusters) {
      const d = Math.hypot(c.cx - p.X, c.cy - p.Y);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    if (best) {
      best.members.push(p);
      const n = best.members.length;
      best.cx = (best.cx * (n - 1) + p.X) / n;
      best.cy = (best.cy * (n - 1) + p.Y) / n;
    } else {
      clusters.push({ cx: p.X, cy: p.Y, members: [p] });
    }
  }
  const halfW = bed[0] / 2 - 1.5,
    halfD = bed[1] / 2 - 1.5;
  return clusters.map((c) => {
    const tx = Math.max(-halfW, Math.min(halfW, c.cx));
    const ty = Math.max(-halfD, Math.min(halfD, c.cy));
    const maxH = Math.max(...c.members.map((m) => m.h));
    return {
      tx,
      ty,
      maxH,
      splitZ: maxH * 0.38,
      branches: c.members,
    };
  });
}

function circlePath(cx, cy, r, segs = 12) {
  const path = [];
  for (let j = 0; j < segs; j++) {
    const angle = (j * 2 * Math.PI) / segs;
    path.push([cx + r * Math.cos(angle), cy + r * Math.sin(angle)]);
  }
  path.push(path[0]);
  return path;
}

export function supportLayer(job, i, posts, style = "columns", avoidPolys = null) {
  const z = (i + 0.5) * job.step;
  const insideAnyPart = (px, py) => {
    if (!avoidPolys?.length) return false;
    let depth = 0;
    for (const poly of avoidPolys)
      if (pointInPoly(px, py, poly)) depth++;
    return depth % 2 === 1;
  };
  if (style === "tree" && posts.length) {
    let trees = treeCache.get(posts);
    if (!trees) {
      trees = buildTreeSupports(posts, job.bed);
      treeCache.set(posts, trees);
    }
    const paths = [];
    for (const tr of trees) {
      const active = tr.branches.filter(
        (b) => b.h - z >= (job.resin ? 0 : job.step),
      );
      if (!active.length) continue;
      if (z <= tr.splitZ) {
        let tx = tr.tx,
          ty = tr.ty;
        if (insideAnyPart(tx, ty)) {
          // Route trunk outward clear of part contours.
          const stepR = 2;
          let moved = false;
          for (let rad = stepR; rad <= 16 && !moved; rad += stepR) {
            for (let k = 0; k < 8; k++) {
              const ang = (k * Math.PI) / 4;
              const cx = tx + rad * Math.cos(ang);
              const cy = ty + rad * Math.sin(ang);
              if (!insideAnyPart(cx, cy)) {
                tx = cx;
                ty = cy;
                moved = true;
                break;
              }
            }
          }
        }
        const r = Math.min(1.8, 0.9 + active.length * 0.08);
        paths.push(circlePath(tx, ty, r));
      } else {
        for (const b of active) {
          const span = Math.max(0.1, b.h - tr.splitZ);
          const t = Math.max(0, Math.min(1, (z - tr.splitZ) / span));
          let x = tr.tx + (b.X - tr.tx) * t;
          let y = tr.ty + (b.Y - tr.ty) * t;
          if (insideAnyPart(x, y)) {
            if (!insideAnyPart(b.X, b.Y)) {
              x = b.X;
              y = b.Y;
            } else {
              for (let k = 0; k < 8; k++) {
                const ang = (k * Math.PI) / 4;
                const cx = x + 3 * Math.cos(ang);
                const cy = y + 3 * Math.sin(ang);
                if (!insideAnyPart(cx, cy)) {
                  x = cx;
                  y = cy;
                  break;
                }
              }
            }
          }
          const remaining = b.h - z;
          const r = job.resin
            ? Math.min(0.65, 0.18 + remaining * 0.35)
            : remaining <= 2 * job.step
              ? 0.8
              : 0.55 + (1 - t) * 0.3;
          paths.push(circlePath(x, y, r));
        }
      }
    }
    return paths;
  }
  const paths = [];
  for (const { X, Y, h } of posts) {
    const remaining = h - z;
    if (remaining < (job.resin ? 0 : job.step)) continue;
    const r = job.resin
      ? Math.min(0.65, 0.18 + remaining * 0.5)
      : remaining <= 2 * job.step
        ? 0.85
        : 0.6;
    paths.push(circlePath(X, Y, r));
  }
  return paths;
}

function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0],
      yi = poly[i][1];
    const xj = poly[j][0],
      yj = poly[j][1];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi)
      inside = !inside;
  }
  return inside;
}

function polyCentroid(poly) {
  let sx = 0,
    sy = 0;
  for (const p of poly) {
    sx += p[0];
    sy += p[1];
  }
  return [sx / (poly.length || 1), sy / (poly.length || 1)];
}

export function detectSuctionCups(job, getContoursFn) {
  if (!job?.resin) return { count: 0, layers: [] };
  function holeInfos(contours) {
    const holes = [];
    if (!contours || contours.length < 2) return holes;
    for (let a = 0; a < contours.length; a++) {
      const p = contours[a][0];
      if (!p) continue;
      let depth = 0;
      for (let b = 0; b < contours.length; b++) {
        if (a !== b && pointInPoly(p[0], p[1], contours[b])) depth++;
      }
      if (depth % 2 === 1) {
        const c = polyCentroid(contours[a]);
        holes.push({ x: c[0], y: c[1], poly: contours[a] });
      }
    }
    return holes;
  }
  const matchDist = 6;
  const connected = (a, b) =>
    Math.hypot(a.x - b.x, a.y - b.y) <= matchDist ||
    pointInPoly(a.x, a.y, b.poly) ||
    pointInPoly(b.x, b.y, a.poly);
  const connectedAny = (h, list) => list.some((q) => connected(h, q));

  const stride = Math.max(1, Math.ceil(job.count / 60));
  let vented = [];
  try {
    vented = holeInfos(getContoursFn(job, 0));
  } catch {}
  let prevHoles = vented.slice();
  // Active unvented cavities: { x, y, poly, streak, counted }
  let active = [];
  const cupLayers = [];
  let cups = 0;
  for (let i = 1; i < job.count - 1; i += stride) {
    let contours;
    try {
      contours = getContoursFn(job, i);
    } catch {
      continue;
    }
    const holes = holeInfos(contours);
    const nextActive = [];
    const nextVented = [];
    for (const h of holes) {
      if (connectedAny(h, vented)) {
        nextVented.push(h);
        continue;
      }
      const match = active.find((c) => connected(h, c));
      if (match) {
        match.x = h.x;
        match.y = h.y;
        match.poly = h.poly;
        match.streak++;
        if (match.streak === 3 && !match.counted) {
          match.counted = true;
          cups++;
        }
        if (match.counted) cupLayers.push(i + 1);
        nextActive.push(match);
      } else if (!connectedAny(h, prevHoles)) {
        // Brand-new cavity opened above solid material -> potential suction cup!
        nextActive.push({ x: h.x, y: h.y, poly: h.poly, streak: 1, counted: false });
      }
    }
    vented = nextVented;
    active = nextActive;
    prevHoles = holes;
  }
  return { count: cups, layers: [...new Set(cupLayers)] };
}

export function exposure(settings, count) {
  const { normal, bottom, base } = settings;
  if (
    !Number.isFinite(normal) ||
    normal < 0.1 ||
    normal > 60 ||
    !Number.isFinite(bottom) ||
    bottom < normal ||
    bottom > 180 ||
    !Number.isInteger(base) ||
    base < 0 ||
    base > 100
  )
    throw Error(
      "Check resin exposure. Bottom must be at least normal. Use 0–100 base layers.",
    );
  return {
    normal,
    bottom,
    base: Math.min(base, count),
    totalSeconds:
      Math.min(base, count) * bottom + Math.max(0, count - base) * normal,
  };
}
export function resinEstimate(settings, count) {
  const timing = exposure(settings, count);
  const liftMm = Number.isFinite(settings.liftMm)
    ? Math.max(0, Math.min(25, settings.liftMm))
    : 5;
  const liftSpeed = Number.isFinite(settings.liftSpeed)
    ? Math.max(10, Math.min(300, settings.liftSpeed))
    : 60;
  const restSec = Number.isFinite(settings.restSec)
    ? Math.max(0, Math.min(30, settings.restSec))
    : 1;
  const perLayerCycle = (liftMm * 2) / (liftSpeed / 60) + restSec;
  const liftSeconds = count * perLayerCycle;
  return {
    exposureSeconds: timing.totalSeconds,
    liftSeconds,
    totalMinutes: (timing.totalSeconds + liftSeconds) / 60,
  };
}
const startup = {
  "Prusa MK4S":
    'M862.3 P "MK4S"\nM862.1 P0.4\nM140 S{BED}\nM104 S170\nM190 S{BED}\nM109 S170\nG28\nG29 P1\nG29 P3.2\nG29 P3.13\nG29 A\nM109 S{NOZZLE}',
  "Bambu Lab X1C":
    "M1002 gcode_claim_action : 0\nM140 S{BED}\nM104 S{NOZZLE}\nM190 S{BED}\nG28\nM109 S{NOZZLE}",
  "Voron 2.4 300":
    "PRINT_START BED={BED} EXTRUDER={NOZZLE}\nG28\nQUAD_GANTRY_LEVEL",
  "Ender-3 V3 SE":
    "M220 S100\nM221 S100\nM140 S{BED}\nM104 S150\nM190 S{BED}\nG28\nM420 S1\nM109 S{NOZZLE_E}",
  "Kobra S1": "G9111 bedTemp={BED} extruderTemp={NOZZLE}",
};
export function header(
  name,
  mat = materials.PLA,
  allowCustom = false,
  fwOpts = {},
) {
  let tmpl;
  if (Object.hasOwn(startup, name)) {
    tmpl = startup[name];
  } else if (allowCustom) {
    tmpl = "M140 S{BED}\nM104 S{NOZZLE}\nM190 S{BED}\nG28\nM109 S{NOZZLE}";
  } else {
    throw Error("No validated G-code mapping for this selection");
  }
  const m = typeof mat === "string" ? materials[mat] || materials.PLA : mat;
  const reqFw = (fwOpts?.firmware || "auto").toLowerCase();
  const fw =
    reqFw !== "auto"
      ? reqFw
      : /voron/i.test(name)
        ? "klipper"
        : /bambu/i.test(name)
          ? "bambu"
          : /prusa/i.test(name)
            ? "prusa"
            : "marlin";
  const body = tmpl
    .replaceAll("{BED}", String(m.bed))
    .replaceAll("{NOZZLE}", String(m.nozzle))
    .replaceAll("{NOZZLE_E}", String(m.name === "PLA" ? 205 : m.nozzle));
  const extra = [];
  const pa = Number(fwOpts?.pa) || 0;
  if (pa > 0 && pa <= 1.5) {
    extra.push(
      fw === "klipper"
        ? `SET_PRESSURE_ADVANCE ADVANCE=${pa.toFixed(4)}`
        : `M900 K${pa.toFixed(4)}`,
    );
  }
  const accel = Number(fwOpts?.accel) || 0;
  if (accel >= 500 && accel <= 25000) {
    const a = Math.round(accel);
    extra.push(
      fw === "klipper"
        ? `SET_VELOCITY_LIMIT ACCEL=${a}`
        : `M204 P${a} T${Math.round(a * 1.2)}`,
    );
  }
  return (
    "; Omega Print Studio Pro 1.0 | verify machine G-code before printing | " +
    name +
    " | " +
    fw.toUpperCase() +
    " | " +
    m.name +
    " 0.4 mm / 1.75 mm\nG90\n" +
    body +
    (extra.length ? "\n" + extra.join("\n") : "") +
    "\nG90\nM83\nG92 E0\n"
  );
}
export function footer(job) {
  return (
    "M400\nG90\nG0 Z" +
    Math.min(job.bed[2], job.count * job.step + 2).toFixed(3) +
    " F420\nM400\nM104 S0\nM140 S0\nM107\nM84\n"
  );
}
