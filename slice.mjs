import C from "clipper-lib";
import { beds, mesh, check, valid } from "./model.mjs";
import { materials } from "./process.mjs";
const S = 10000;
export function prepare(project, step) {
  if (!valid(project)) throw Error("Invalid project");
  const bed =
      beds[project.bed] ||
      (project.customBed?.name === project.bed ? project.customBed.size : null);
  if (!bed) throw Error("Unknown printer profile");
  const resin = bed[3] === "Resin";
  if (
    !Number.isFinite(step) ||
    step < (resin ? 0.025 : 0.1) ||
    step > (resin ? 0.1 : 0.3)
  )
    throw Error("Invalid layer height");
  const objects = project.parts.map(mesh);
  const xyScale = 1 + (Number(project.shrinkage) || 0) / 100;
  if (xyScale !== 1) {
    for (const obj of objects) {
      obj.geometry.applyMatrix4(obj.matrixWorld);
      obj.geometry.scale(xyScale, xyScale, 1);
      obj.position.set(0, 0, 0);
      obj.rotation.set(0, 0, 0);
      obj.scale.set(1, 1, 1);
      obj.updateMatrixWorld(true);
    }
  }
  const status = check(objects, bed);
  if (status !== "Within build volume") throw Error(status);
  const maxLayers = Math.floor((bed[2] + 1e-6) / step);
  const layersFor = (topZ) =>
    Math.min(maxLayers, Math.max(1, Math.ceil(topZ / step - 0.5 - 1e-9)));
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  const triangles = objects.map((obj, idx) => {
    const g =
      xyScale !== 1 ? obj.geometry : obj.geometry.applyMatrix4(obj.matrixWorld);
    g.computeBoundingBox();
    const bb = g.boundingBox;
    minX = Math.min(minX, bb.min.x);
    minY = Math.min(minY, bb.min.y);
    maxX = Math.max(maxX, bb.max.x);
    maxY = Math.max(maxY, bb.max.y);
    const a = (g.index ? g.toNonIndexed() : g).attributes.position.array;
    return {
      a,
      layers: layersFor(Math.min(bed[2], bb.max.z)),
      extruder: project.parts[idx]?.extruder || 1,
    };
  });
  const count = Math.max(...triangles.map((t) => t.layers));
  return {
    bed,
    resin,
    step,
    count,
    triangles,
    bounds: [minX, minY, maxX, maxY],
    colorSwaps: Array.isArray(project.colorSwaps) ? project.colorSwaps : [],
    ams: Array.isArray(project.ams) ? project.ams : null,
    _cache: new Map(),
  };
}
// Intersect the actual transformed triangles, sampling halfway through each layer.
function section(a, z) {
  const links = new Map(),
    loops = [];
  function link(p, q) {
    const key = p.X + "," + p.Y;
    if (!links.has(key)) links.set(key, []);
    links.get(key).push(q);
  }
  for (let i = 0; i < a.length; i += 9) {
    let p;
    for (let j = i; j < i + 9; j += 3) {
      const k = j === i + 6 ? i : j + 3;
      if (a[j + 2] > z === a[k + 2] > z) continue;
      const t = (z - a[j + 2]) / (a[k + 2] - a[j + 2]);
      const coord = (n) =>
        Math.round(S * (a[j + n] + t * (a[k + n] - a[j + n])));
      const q = { X: coord(0), Y: coord(1) };
      if (!p) p = q;
      else if (q.X !== p.X || q.Y !== p.Y) {
        link(p, q);
        link(q, p);
      }
    }
  }
  for (const [start] of links) {
    const loop = [];
    let key = start,
      prev = "";
    do {
      const pair = links.get(key);
      if (pair?.length !== 2)
        throw Error("Ambiguous cross-section. Adjust layer height.");
      links.delete(key);
      const next = pair.find((v) => v.X + "," + v.Y !== prev) || pair[0];
      loop.push(next);
      prev = key;
      key = next.X + "," + next.Y;
    } while (key !== start);
    if (loop.length >= 3) loops.push(loop);
  }
  return C.Clipper.SimplifyPolygons(loops, C.PolyFillType.pftEvenOdd);
}
export function layerContours(job, i) {
  if (!job._cache) job._cache = new Map();
  const key = "all:" + i;
  if (job._cache.has(key)) return job._cache.get(key);
  const all = [];
  for (const { a, layers } of job.triangles) {
    if (i < layers) all.push(...section(a, (i + 0.5) * job.step));
  }
  const mm = all.map((path) => path.map((p) => [p.X / S, p.Y / S]));
  if (job._cache.size > 40) job._cache.clear();
  job._cache.set(key, mm);
  return mm;
}
function offsetPaths(paths, mm) {
  const offset = new C.ClipperOffset(2, 100),
    result = [];
  offset.AddPaths(paths, C.JoinType.jtRound, C.EndType.etClosedPolygon);
  offset.Execute(result, mm * S);
  return result;
}
function inset(paths, mm) {
  return offsetPaths(paths, -mm);
}
function outset(paths, mm) {
  return offsetPaths(paths, mm);
}
function clipDiff(subject, clip) {
  const cl = new C.Clipper();
  cl.AddPaths(subject, C.PolyType.ptSubject, true);
  cl.AddPaths(clip, C.PolyType.ptClip, true);
  const out = [];
  cl.Execute(
    C.ClipType.ctDifference,
    out,
    C.PolyFillType.pftEvenOdd,
    C.PolyFillType.pftEvenOdd,
  );
  return out;
}
function clipUnion(paths) {
  if (paths.length <= 1) return paths;
  const cl = new C.Clipper();
  cl.AddPaths(paths, C.PolyType.ptSubject, true);
  const out = [];
  cl.Execute(
    C.ClipType.ctUnion,
    out,
    C.PolyFillType.pftNonZero,
    C.PolyFillType.pftNonZero,
  );
  return out;
}
function polyAreaAbs(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++)
    a += (poly[j].X + poly[i].X) * (poly[j].Y - poly[i].Y);
  return Math.abs(a) / (2 * S * S);
}
function polysSpan(polys) {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const p of polys)
    for (const q of p) {
      minX = Math.min(minX, q.X);
      maxX = Math.max(maxX, q.X);
      minY = Math.min(minY, q.Y);
      maxY = Math.max(maxY, q.Y);
    }
  return [maxX - minX, maxY - minY];
}
function pointInPolyMM(px, py, poly) {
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
export function computeAdaptiveLayers(job, baseStep) {
  const maxZ = Math.min(job.bed[2], job.count * baseStep);
  const minH = Math.max(0.05, baseStep * 0.5);
  const layers = [];
  let z = 0;
  const areaAt = (zv) => {
    let total = 0;
    for (const { a } of job.triangles) {
      for (const p of section(a, zv)) total += polyAreaAbs(p);
    }
    return total;
  };
  let prevArea = areaAt(Math.min(maxZ - 0.01, minH * 0.5));
  while (z < maxZ - 1e-4 && layers.length < 4000) {
    const probeZ = Math.min(maxZ - 0.01, z + baseStep * 0.5);
    const nextArea = areaAt(probeZ);
    const relDiff =
      prevArea > 1e-3 ? Math.abs(nextArea - prevArea) / prevArea : 1;
    // Fine layers (0.5x) on domes/tapers/rapidly changing slopes; full layers on straight walls.
    const h = Math.min(maxZ - z, relDiff > 0.04 ? minH : baseStep);
    if (h < 0.02) break;
    layers.push({ zMid: z + h * 0.5, zTop: z + h, h });
    z += h;
    prevArea = nextArea;
  }
  return layers;
}
function hatch(paths, pitch, flip) {
  const lines = [],
    u = flip ? "Y" : "X",
    v = flip ? "X" : "Y";
  let min = Infinity,
    max = -Infinity;
  for (const path of paths)
    for (const p of path) {
      min = Math.min(min, p[v]);
      max = Math.max(max, p[v]);
    }
  for (let y = min + pitch / 2; y < max; y += pitch) {
    const xs = [];
    for (const path of paths) {
      let a = path.at(-1);
      for (const b of path) {
        if (a[v] > y !== b[v] > y)
          xs.push(a[u] + ((b[u] - a[u]) * (y - a[v])) / (b[v] - a[v]));
        a = b;
      }
    }
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i += 2) {
      const line = [xs[i - 1], xs[i]].map((x) => ({ [u]: x, [v]: y }));
      if (lines.length % 2) line.reverse();
      lines.push(line);
    }
  }
  return lines;
}
function gyroidFill(core, density, layerZ) {
  if (!core.length) return [];
  const pitchMm = Math.max(1.2, (0.4 * 100) / Math.max(5, density));
  const pitch = pitchMm * S;
  const amp = pitch * 0.24;
  const waveLen = Math.max(4, pitchMm * 2.4) * S;
  const phase = (layerZ / Math.max(2, pitchMm * 0.6)) * Math.PI * 2;
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const path of core)
    for (const p of path) {
      minX = Math.min(minX, p.X);
      maxX = Math.max(maxX, p.X);
      minY = Math.min(minY, p.Y);
      maxY = Math.max(maxY, p.Y);
    }
  const segStep = Math.max(S * 0.5, waveLen / 16);
  const subjects = [];
  let rowIdx = 0;
  for (let y0 = minY - amp; y0 <= maxY + amp; y0 += pitch) {
    const dir = rowIdx % 2 === 0 ? 1 : -1;
    const pts = [];
    for (let x = minX; x <= maxX + segStep; x += segStep) {
      const xx = Math.min(x, maxX);
      const yy = Math.round(
        y0 + dir * amp * Math.sin((2 * Math.PI * xx) / waveLen + phase),
      );
      pts.push({ X: Math.round(xx), Y: yy });
    }
    if (pts.length >= 2) subjects.push(pts);
    rowIdx++;
  }
  if (!subjects.length) return [];
  const cl = new C.Clipper();
  cl.AddPaths(subjects, C.PolyType.ptSubject, false);
  cl.AddPaths(core, C.PolyType.ptClip, true);
  const tree = new C.PolyTree();
  cl.Execute(
    C.ClipType.ctIntersection,
    tree,
    C.PolyFillType.pftNonZero,
    C.PolyFillType.pftEvenOdd,
  );
  return C.Clipper.OpenPathsFromPolyTree(tree);
}
function concentricFill(contours, stepMm, startMm) {
  const rings = [];
  let cur = startMm;
  for (let guard = 0; guard < 120; guard++) {
    const loops = inset(contours, cur);
    if (!loops.length) break;
    rings.push(...loops);
    cur += stepMm;
  }
  return rings;
}
function alignSeam(pts, seam, ref, layerIdx = 0) {
  if (pts.length < 3) return pts;
  let best = 0;
  if (seam === "random") {
    best = (layerIdx * 131 + 17) % pts.length;
  } else if (seam === "nearest" && ref) {
    let bestD = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.hypot(pts[i][0] - ref[0], pts[i][1] - ref[1]);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
  } else {
    let bestY = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i][1] > bestY) {
        bestY = pts[i][1];
        best = i;
      }
    }
  }
  return pts.slice(best).concat(pts.slice(0, best));
}
function orderPaths(paths, startRef = [0, 0]) {
  if (paths.length <= 1) return paths;
  const remaining = paths.slice();
  const out = [];
  let cur = startRef;
  while (remaining.length) {
    let bestIdx = 0,
      bestRev = false,
      bestD = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const p = remaining[i];
      const a = p[0],
        b = p[p.length - 1];
      const closed = a[0] === b[0] && a[1] === b[1];
      const d0 = Math.hypot(a[0] - cur[0], a[1] - cur[1]);
      if (d0 < bestD) {
        bestD = d0;
        bestIdx = i;
        bestRev = false;
      }
      if (!closed) {
        const d1 = Math.hypot(b[0] - cur[0], b[1] - cur[1]);
        if (d1 < bestD) {
          bestD = d1;
          bestIdx = i;
          bestRev = true;
        }
      }
    }
    const picked = remaining.splice(bestIdx, 1)[0];
    const ordered = bestRev ? picked.slice().reverse() : picked;
    if (bestRev) {
      if (picked.outer) ordered.outer = picked.outer;
      if (picked.extruder) ordered.extruder = picked.extruder;
      if (picked.flow !== undefined) ordered.flow = picked.flow;
      if (picked.scarf) ordered.scarf = picked.scarf;
    }
    out.push(ordered);
    cur = ordered[ordered.length - 1];
  }
  return out;
}
function getPartContours(job, partIdx, layerIdx) {
  if (!job._cache) job._cache = new Map();
  const key = partIdx + ":" + layerIdx;
  if (job._cache.has(key)) return job._cache.get(key);
  const { a, layers } = job.triangles[partIdx];
  const res = layerIdx < layers ? section(a, (layerIdx + 0.5) * job.step) : [];
  if (job._cache.size > 60) job._cache.clear();
  job._cache.set(key, res);
  return res;
}

export function layerDetail(job, i, infill = 20, opts = {}) {
  const { triangles, step, resin, count, bed } = job;
  const zMid = Number.isFinite(opts.zMid) ? opts.zMid : (i + 0.5) * step;
  const totalCount = opts.totalCount ?? count;
  if (
    !Number.isInteger(i) ||
    i < 0 ||
    i >= totalCount ||
    !Number.isFinite(infill) ||
    infill < 0 ||
    infill > 100
  )
    throw Error("Invalid layer settings");
  const wallsCount = Math.max(1, Math.min(4, Math.round(opts.walls ?? 2)));
  const pattern = opts.pattern || "rectilinear";
  const seam = opts.seam || "aligned";
  const elephantFootMm =
    !resin && i === 0 && Number(opts.elephantFootMm) > 0
      ? Math.min(0.5, Number(opts.elephantFootMm))
      : 0;
  const adhesion =
    opts.adhesion || (opts.brim && opts.brim > 0 ? "brim" : "none");
  const brimMm =
    i === 0 && adhesion === "brim"
      ? Math.max(0, Math.min(12, opts.brim ?? 4))
      : 0;
  const doSkirt = i === 0 && adhesion === "skirt";
  const checkBridges = !resin && i > 0 && opts.bridges !== false;
  const mm = (path) => path.map((p) => [p.X / S, p.Y / S]);
  const allWalls = [],
    allBridges = [],
    allInfill = [],
    allBrim = [],
    allRawContours = [];
  const halfW = bed[0] / 2 - 0.05,
    halfD = bed[1] / 2 - 0.05;
  const clampPt = ([x, y]) => [
    Math.max(-halfW, Math.min(halfW, x)),
    Math.max(-halfD, Math.min(halfD, y)),
  ];
  for (let pIdx = 0; pIdx < triangles.length; pIdx++) {
    const { a, layers, extruder = 1 } = triangles[pIdx];
    const partTopZ = layers * step;
    if (opts.zMid !== undefined ? zMid > partTopZ + 1e-4 : i >= layers)
      continue;
    let contours =
      opts.zMid !== undefined ? section(a, zMid) : getPartContours(job, pIdx, i);
    if (!contours.length) {
      if (opts.zMid !== undefined) continue;
      throw Error("Empty layer " + (i + 1) + ". Try a different layer height.");
    }
    if (resin) {
      allWalls.push(...contours.map(mm));
      continue;
    }
    if (elephantFootMm > 0) {
      const comp = inset(contours, elephantFootMm);
      if (comp.length) contours = comp;
    }
    if (i === 0 && (doSkirt || brimMm > 0)) allRawContours.push(...contours);
    const wallPaths = [];
    for (let k = 0; k < wallsCount; k++) {
      for (const p of inset(contours, 0.2 + k * 0.4)) {
        const seamMode = seam === "scarf" ? "aligned" : seam;
        const loop = alignSeam(mm(p), seamMode, wallPaths.at(-1)?.at(-1), i);
        const closed = [...loop, loop[0]];
        closed.extruder = extruder;
        if (k === 0) {
          closed.outer = true;
          if (seam === "scarf" && closed.length >= 4) {
            closed.scarf = { lenMm: 6 };
          }
        }
        wallPaths.push(closed);
      }
    }
    const finalWalls = wallPaths.length
      ? wallPaths
      : contours.map((path) => {
          const [sx, sy] = polysSpan([path]);
          const tipWidthMm = Math.min(sx, sy) / S;
          const loop = alignSeam(
            mm(path),
            seam === "scarf" ? "aligned" : seam,
            null,
            i,
          );
          const closed = [...loop, loop[0]];
          closed.flow = Math.max(0.35, Math.min(1, tipWidthMm / 0.8));
          closed.outer = true;
          closed.extruder = extruder;
          return closed;
        });
    allWalls.push(...finalWalls);
    const startOff = 0.2 + (wallsCount - 1) * 0.4 + 0.36;
    const core = inset(contours, startOff);
    let normalCore = core;
    if (checkBridges && core.length) {
      const prev =
        opts.zMid !== undefined
          ? section(a, Math.max(0.05, zMid - (opts.layerH || step)))
          : getPartContours(job, pIdx, i - 1);
      if (prev.length) {
        const supported = outset(prev, 0.45);
        const unsupported = clipDiff(core, supported);
        if (unsupported.length) {
          const bridgeArea = inset(unsupported, 0.12);
          if (bridgeArea.length) {
            // Span-aligned bridge infill: hatch along the shorter span!
            for (const region of bridgeArea) {
              const [sx, sy] = polysSpan([region]);
              const flip = sy < sx;
              for (const bp of hatch([region], S * 0.4, flip).map(mm)) {
                bp.extruder = extruder;
                allBridges.push(bp);
              }
            }
            normalCore = clipDiff(core, unsupported);
          }
        }
      }
    }
    const isSolid =
      opts.zMid !== undefined
        ? zMid < step * 3 || zMid > partTopZ - step * 3
        : i < 3 || i >= layers - 3;
    const density = isSolid ? 100 : infill;
    const pushFill = (path) => {
      path.extruder = extruder;
      allInfill.push(path);
    };
    if (density > 0 && normalCore.length) {
      if (!isSolid && pattern === "concentric") {
        const stepMm = Math.max(0.4, (0.4 * 100) / density);
        for (const p of concentricFill(contours, stepMm, startOff + 0.2)) {
          const loop = mm(p);
          pushFill([...loop, loop[0]]);
        }
      } else if (!isSolid && pattern === "gyroid") {
        const lines = gyroidFill(normalCore, density, zMid);
        for (const l of lines.filter((l) => l.length >= 2).map(mm)) pushFill(l);
      } else if (!isSolid && pattern === "grid") {
        const pitch = (S * 80) / density;
        for (const l of hatch(normalCore, pitch, false).map(mm)) pushFill(l);
        for (const l of hatch(normalCore, pitch, true).map(mm)) pushFill(l);
      } else {
        const pitch = (S * 40) / density;
        for (const l of hatch(normalCore, pitch, i % 2).map(mm)) pushFill(l);
      }
    }
  }
  // Generate merged brim / skirt across ALL parts so neighboring brims never overlap!
  if (!resin && allRawContours.length) {
    const merged = clipUnion(allRawContours);
    if (doSkirt) {
      for (const d of [4.0, 4.4]) {
        for (const p of outset(merged, d)) {
          const ring = mm(p).map(clampPt);
          allBrim.push([...ring, ring[0]]);
        }
      }
    } else if (brimMm > 0) {
      for (let d = 0.4; d <= brimMm + 1e-6; d += 0.4) {
        for (const p of outset(merged, d)) {
          const ring = mm(p).map(clampPt);
          allBrim.push([...ring, ring[0]]);
        }
      }
    }
  }
  const orderedBrim = resin ? allBrim : orderPaths(allBrim);
  const orderedWalls = resin ? allWalls : orderPaths(allWalls);
  const orderedBridges = resin
    ? allBridges
    : orderPaths(allBridges, orderedWalls.at(-1)?.at(-1) || [0, 0]);
  const orderedInfill = resin
    ? allInfill
    : orderPaths(
        allInfill,
        orderedBridges.at(-1)?.at(-1) || orderedWalls.at(-1)?.at(-1) || [0, 0],
      );
  return {
    brim: orderedBrim,
    walls: orderedWalls,
    bridges: orderedBridges,
    infill: orderedInfill,
    paths: orderedBrim.concat(orderedWalls, orderedBridges, orderedInfill),
  };
}
export function layer(job, i, infill = 20, opts = {}) {
  return layerDetail(job, i, infill, opts).paths;
}
function circumcircle(a, b, c) {
  const ax = a[0],
    ay = a[1];
  const bx = b[0],
    by = b[1];
  const cx = c[0],
    cy = c[1];
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-7) return null;
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  const ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
  const uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
  return { cx: ux, cy: uy, r: Math.hypot(ax - ux, ay - uy) };
}

/**
 * Fits G2 (CW) / G3 (CCW) circular arcs to dense polyline segments within tol mm.
 * Returns array of commands: { type: "G1"|"G2"|"G3", to, cx?, cy?, r?, len }.
 */
export function fitArcs(path, tol = 0.02) {
  const cmds = [];
  const n = path.length;
  let i = 0;
  while (i < n - 1) {
    if (i + 3 < n) {
      let bestEnd = -1;
      let bestCircle = null;
      let bestCw = false;
      const p0 = path[i];
      for (let j = Math.min(n - 1, i + 24); j >= i + 3; j--) {
        const mid = path[Math.floor((i + j) * 0.5)];
        const pj = path[j];
        const circ = circumcircle(p0, mid, pj);
        if (!circ || circ.r < 1 || circ.r > 500) continue;
        // Verify all intermediate vertices lie within tol of radius
        let ok = true;
        let totalAngle = 0;
        let sign = 0;
        for (let k = i; k < j; k++) {
          const pk = path[k],
            pn = path[k + 1];
          const rk = Math.hypot(pk[0] - circ.cx, pk[1] - circ.cy);
          const rn = Math.hypot(pn[0] - circ.cx, pn[1] - circ.cy);
          if (Math.abs(rk - circ.r) > tol || Math.abs(rn - circ.r) > tol) {
            ok = false;
            break;
          }
          // Check midpoint chord deviation too
          const mx = (pk[0] + pn[0]) * 0.5,
            my = (pk[1] + pn[1]) * 0.5;
          const chordErr =
            circ.r - Math.hypot(mx - circ.cx, my - circ.cy);
          if (chordErr > Math.max(tol * 2, 0.05)) {
            ok = false;
            break;
          }
          const a1 = Math.atan2(pk[1] - circ.cy, pk[0] - circ.cx);
          const a2 = Math.atan2(pn[1] - circ.cy, pn[0] - circ.cx);
          let da = a2 - a1;
          while (da > Math.PI) da -= Math.PI * 2;
          while (da < -Math.PI) da += Math.PI * 2;
          if (Math.abs(da) < 1e-6) continue;
          const s = da > 0 ? 1 : -1;
          if (sign === 0) sign = s;
          else if (sign !== s) {
            ok = false;
            break;
          }
          totalAngle += Math.abs(da);
        }
        if (ok && sign !== 0 && totalAngle >= 0.08 && totalAngle <= Math.PI * 0.97) {
          bestEnd = j;
          bestCircle = circ;
          bestCw = sign < 0;
          break;
        }
      }
      if (bestEnd > i && bestCircle) {
        let len = 0;
        for (let k = i; k < bestEnd; k++) {
          len += Math.hypot(
            path[k + 1][0] - path[k][0],
            path[k + 1][1] - path[k][1],
          );
        }
        cmds.push({
          type: bestCw ? "G2" : "G3",
          from: path[i],
          to: path[bestEnd],
          cx: bestCircle.cx,
          cy: bestCircle.cy,
          r: bestCircle.r,
          len,
        });
        i = bestEnd;
        continue;
      }
    }
    const len = Math.hypot(
      path[i + 1][0] - path[i][0],
      path[i + 1][1] - path[i][1],
    );
    cmds.push({ type: "G1", from: path[i], to: path[i + 1], len });
    i++;
  }
  return cmds;
}

export function gcode(job, i, paths, opts = {}) {
  const [w, d] = job.bed;
  const f = (x) => x.toFixed(4);
  const layerH = Number.isFinite(opts.layerH) ? opts.layerH : job.step;
  const z = Number.isFinite(opts.zTop) ? opts.zTop : (i + 1) * job.step;
  const retract = Number.isFinite(opts.retract)
    ? Math.max(0, Math.min(5, opts.retract))
    : 0.8;
  const zhop = Number.isFinite(opts.zhop)
    ? Math.max(0, Math.min(2, opts.zhop))
    : 0;
  const wipeMm = Number.isFinite(opts.wipeMm)
    ? Math.max(0, Math.min(3, opts.wipeMm))
    : 0;
  const arcFitting = Boolean(opts.arcFitting);
  const cooling = opts.cooling !== false;
  const combing = opts.combing !== false;
  const partContours = opts.partContours || null;
  const fanMax = Number.isFinite(opts.fanMax)
    ? Math.max(0, Math.min(100, opts.fanMax))
    : 100;
  const fanFull = Math.round((fanMax / 100) * 255);
  const fanHalf = Math.round((fanMax / 100) * 128);
  const printFeed = opts.speedMmS ? Math.round(opts.speedMmS * 60) : 1800;
  const ePerMm = (0.4 * layerH) / (Math.PI * 0.875 ** 2);
  const lines = [";LAYER:" + i];

  const emitPrimeTower = () => {
    const px = Math.min(w - 14, 18);
    const py = Math.min(d - 14, 18);
    lines.push(";PRIME_TOWER");
    lines.push(`G0 X${f(px)} Y${f(py)} F4200`);
    const side = 12;
    const pts = [
      [px + side, py],
      [px + side, py + side],
      [px, py + side],
      [px, py],
    ];
    for (const [tx, ty] of pts) {
      lines.push(`G1 X${f(tx)} Y${f(ty)} E${(side * ePerMm).toFixed(6)} F1200`);
    }
  };

  if (opts.colorSwap) {
    const slot = Math.max(1, Math.min(4, Math.round(opts.colorSwap.slot || 2)));
    lines.push(`;COLOR_CHANGE Slot ${slot}`);
    lines.push(opts.colorSwap.mode === "tool" ? `T${slot - 1}` : "M600");
    if (opts.primeTower) emitPrimeTower();
  }

  if (cooling) {
    if (i === 0) lines.push("M106 S0");
    else if (i === 1) lines.push("M106 S" + fanHalf);
    else if (i === 2) lines.push("M106 S" + fanFull);
  }
  lines.push("G0 Z" + f(z) + " F480");

  // Group by extruder only when multiple extruders are active on this layer
  const extSet = new Set(paths.map((p) => p.extruder || 1));
  const orderedPaths =
    extSet.size > 1
      ? [...paths].sort((a, b) => (a.extruder || 1) - (b.extruder || 1))
      : paths;
  let activeExt = opts.activeExtruder || 1;

  let prev = null;
  let prevSeg = null;
  let retracted = false;
  const bridgeSet = opts.bridgePaths ? new Set(opts.bridgePaths) : null;
  let bridging = false;
  const insidePart = (mx, my) => {
    if (!partContours?.length) return false;
    let depth = 0;
    for (const poly of partContours)
      if (pointInPolyMM(mx, my, poly)) depth++;
    return depth % 2 === 1;
  };
  const clampBed = (x, y) => {
    if (
      !Number.isFinite(x + y) ||
      Math.abs(x) > w / 2 + 0.001 ||
      Math.abs(y) > d / 2 + 0.001
    )
      throw Error("Invalid toolpath");
    return [
      Math.min(w, Math.max(0, x + w / 2)),
      Math.min(d, Math.max(0, y + d / 2)),
    ];
  };

  for (const path of orderedPaths) {
    if (!path.length) continue;
    const pExt = path.extruder || 1;
    if (extSet.size > 1 && pExt !== activeExt) {
      lines.push(`T${pExt - 1}`);
      if (opts.primeTower) emitPrimeTower();
      activeExt = pExt;
      prev = null;
      prevSeg = null;
    }
    const isBridge = bridgeSet?.has(path) || false;
    if (isBridge && !bridging) {
      lines.push("M106 S255");
      bridging = true;
    } else if (!isBridge && bridging && cooling && i >= 2) {
      lines.push("M106 S" + fanFull);
      bridging = false;
    }
    const flowMult = isBridge ? 0.95 : path.flow ?? 1;
    const baseFeed = isBridge ? 900 : i ? printFeed : 900;
    const feed =
      !isBridge && i > 0 && path.outer
        ? Math.round(baseFeed * 0.7)
        : baseFeed;

    const [sx, sy] = path[0];
    const [scx, scy] = clampBed(sx, sy);
    const travel = prev ? Math.hypot(sx - prev[0], sy - prev[1]) : 0;
    const combed =
      combing &&
      prev &&
      travel <= 8 &&
      partContours &&
      insidePart((prev[0] + sx) / 2, (prev[1] + sy) / 2);
    if (prev && travel > 1.5 && retract > 0 && !combed) {
      if (wipeMm > 0 && prevSeg) {
        const segLen = Math.hypot(prev[0] - prevSeg[0], prev[1] - prevSeg[1]);
        if (segLen > 0.1) {
          const stepW = Math.min(wipeMm, segLen);
          const wx = prev[0] - ((prev[0] - prevSeg[0]) / segLen) * stepW;
          const wy = prev[1] - ((prev[1] - prevSeg[1]) / segLen) * stepW;
          const [wcx, wcy] = clampBed(wx, wy);
          lines.push("G1 X" + f(wcx) + " Y" + f(wcy) + " E0 F2400");
        }
      }
      lines.push("G1 E-" + retract.toFixed(6) + " F2400");
      if (zhop > 0) lines.push("G0 Z" + f(z + zhop) + " F480");
      retracted = true;
    }
    lines.push("G0 X" + f(scx) + " Y" + f(scy) + " F4200");
    if (retracted) {
      if (zhop > 0) lines.push("G0 Z" + f(z) + " F480");
      lines.push("G1 E" + retract.toFixed(6) + " F2400");
      retracted = false;
    }

    if (path.scarf && path.length >= 4) {
      const scarfLen = path.scarf.lenMm || 6;
      let dist = 0;
      let scarfActive = false;
      for (let j = 1; j < path.length; j++) {
        const [px, py] = path[j - 1];
        const [x, y] = path[j];
        const [cx, cy] = clampBed(x, y);
        const len = Math.hypot(x - px, y - py);
        if (dist < scarfLen) {
          const t = Math.min(1, (dist + len * 0.5) / scarfLen);
          const sz = z - layerH * 0.75 * (1 - t);
          const sFlow = flowMult * (0.25 + 0.75 * t);
          lines.push(
            "G1 X" +
              f(cx) +
              " Y" +
              f(cy) +
              " Z" +
              f(sz) +
              " E" +
              (len * ePerMm * sFlow).toFixed(6) +
              " F" +
              feed,
          );
          scarfActive = true;
        } else {
          const zSuffix = scarfActive ? " Z" + f(z) : "";
          scarfActive = false;
          lines.push(
            "G1 X" +
              f(cx) +
              " Y" +
              f(cy) +
              zSuffix +
              " E" +
              (len * ePerMm * flowMult).toFixed(6) +
              " F" +
              feed,
          );
        }
        dist += len;
        prevSeg = [px, py];
        prev = [x, y];
      }
      if (scarfActive) lines.push("G0 Z" + f(z) + " F480");
    } else if (arcFitting && path.length >= 4) {
      const cmds = fitArcs(path, 0.02);
      for (const cmd of cmds) {
        const [cx, cy] = clampBed(cmd.to[0], cmd.to[1]);
        const eVal = (cmd.len * ePerMm * flowMult).toFixed(6);
        if (cmd.type === "G2" || cmd.type === "G3") {
          const I = cmd.cx - cmd.from[0];
          const J = cmd.cy - cmd.from[1];
          lines.push(
            cmd.type +
              " X" +
              f(cx) +
              " Y" +
              f(cy) +
              " I" +
              f(I) +
              " J" +
              f(J) +
              " E" +
              eVal +
              " F" +
              feed,
          );
        } else {
          lines.push(
            "G1 X" + f(cx) + " Y" + f(cy) + " E" + eVal + " F" + feed,
          );
        }
        prevSeg = cmd.from;
        prev = cmd.to;
      }
    } else {
      for (let j = 1; j < path.length; j++) {
        const [px, py] = path[j - 1];
        const [x, y] = path[j];
        const [cx, cy] = clampBed(x, y);
        const len = Math.hypot(x - px, y - py);
        lines.push(
          "G1 X" +
            f(cx) +
            " Y" +
            f(cy) +
            " E" +
            (len * ePerMm * flowMult).toFixed(6) +
            " F" +
            feed,
        );
        prevSeg = [px, py];
        prev = [x, y];
      }
      if (path.length === 1) prev = [sx, sy];
    }
  }
  return lines.join("\n") + "\n";
}
export function estimateFdm(job, pathsList, scale = 1, mat = materials.PLA) {
  const m = typeof mat === "string" ? materials[mat] || materials.PLA : mat;
  let printMm = 0,
    travelMm = 0,
    printSec = 0;
  for (let idx = 0; idx < pathsList.length; idx++) {
    const paths = pathsList[idx];
    const speedMmS = idx === 0 && scale === 1 ? 15 : m.speedMmS || 30;
    let prev = null;
    for (const path of paths) {
      for (let j = 0; j < path.length; j++) {
        const p = path[j];
        if (!j) {
          if (prev) {
            const d = Math.hypot(p[0] - prev[0], p[1] - prev[1]);
            travelMm += d;
            printSec += d / 70;
          }
        } else {
          const d = Math.hypot(p[0] - path[j - 1][0], p[1] - path[j - 1][1]);
          printMm += d;
          printSec += d / speedMmS;
        }
        prev = p;
      }
    }
  }
  printMm *= scale;
  travelMm *= scale;
  printSec = printSec * scale * 1.15 + job.count * 0.8 + 90;
  const volMm3 = printMm * 0.4 * job.step;
  const filArea = Math.PI * 0.875 ** 2;
  const filamentMeters = volMm3 / filArea / 1000;
  const weightGrams = (volMm3 / 1000) * (m.density || 1.24);
  const costUsd = (weightGrams / 1000) * (m.costPerKg || 22);
  return {
    filamentMeters,
    weightGrams,
    costUsd,
    travelMeters: travelMm / 1000,
    minutes: printSec / 60,
  };
}
