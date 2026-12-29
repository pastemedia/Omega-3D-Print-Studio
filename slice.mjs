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
  const status = check(objects, bed);
  if (status !== "Within build volume") throw Error(status);
  const maxLayers = Math.floor((bed[2] + 1e-6) / step);
  const layersFor = (topZ) =>
    Math.min(maxLayers, Math.max(1, Math.ceil(topZ / step - 0.5 - 1e-9)));
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  const triangles = objects.map((obj) => {
    const g = obj.geometry.applyMatrix4(obj.matrixWorld);
    g.computeBoundingBox();
    const bb = g.boundingBox;
    minX = Math.min(minX, bb.min.x);
    minY = Math.min(minY, bb.min.y);
    maxX = Math.max(maxX, bb.max.x);
    maxY = Math.max(maxY, bb.max.y);
    const a = (g.index ? g.toNonIndexed() : g).attributes.position.array;
    return { a, layers: layersFor(Math.min(bed[2], bb.max.z)) };
  });
  const count = Math.max(...triangles.map((t) => t.layers));
  return {
    bed,
    resin,
    step,
    count,
    triangles,
    bounds: [minX, minY, maxX, maxY],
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
    const { a, layers } = triangles[pIdx];
    const partTopZ = layers * step;
    if (opts.zMid !== undefined ? zMid > partTopZ + 1e-4 : i >= layers)
      continue;
    const contours =
      opts.zMid !== undefined ? section(a, zMid) : getPartContours(job, pIdx, i);
    if (!contours.length) {
      if (opts.zMid !== undefined) continue;
      throw Error("Empty layer " + (i + 1) + ". Try a different layer height.");
    }
    if (resin) {
      allWalls.push(...contours.map(mm));
      continue;
    }
    if (i === 0 && (doSkirt || brimMm > 0)) allRawContours.push(...contours);
    const wallPaths = [];
    for (let k = 0; k < wallsCount; k++) {
      for (const p of inset(contours, 0.2 + k * 0.4)) {
        const loop = alignSeam(mm(p), seam, wallPaths.at(-1)?.at(-1), i);
        wallPaths.push([...loop, loop[0]]);
      }
    }
    const finalWalls = wallPaths.length
      ? wallPaths
      : contours.map((path) => {
          const [sx, sy] = polysSpan([path]);
          const tipWidthMm = Math.min(sx, sy) / S;
          const loop = alignSeam(mm(path), seam, null, i);
          const closed = [...loop, loop[0]];
          closed.flow = Math.max(0.35, Math.min(1, tipWidthMm / 0.8));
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
              allBridges.push(...hatch([region], S * 0.4, flip).map(mm));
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
    if (density > 0 && normalCore.length) {
      if (!isSolid && pattern === "concentric") {
        const stepMm = Math.max(0.4, (0.4 * 100) / density);
        for (const p of concentricFill(contours, stepMm, startOff + 0.2)) {
          const loop = mm(p);
          allInfill.push([...loop, loop[0]]);
        }
      } else if (!isSolid && pattern === "gyroid") {
        const lines = gyroidFill(normalCore, density, zMid);
        allInfill.push(...lines.filter((l) => l.length >= 2).map(mm));
      } else if (!isSolid && pattern === "grid") {
        const pitch = (S * 80) / density;
        allInfill.push(
          ...hatch(normalCore, pitch, false).map(mm),
          ...hatch(normalCore, pitch, true).map(mm),
        );
      } else {
        const pitch = (S * 40) / density;
        allInfill.push(...hatch(normalCore, pitch, i % 2).map(mm));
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
  const cooling = opts.cooling !== false;
  const combing = opts.combing !== false;
  const partContours = opts.partContours || null;
  const fanMax = Number.isFinite(opts.fanMax)
    ? Math.max(0, Math.min(100, opts.fanMax))
    : 100;
  const fanFull = Math.round((fanMax / 100) * 255);
  const fanHalf = Math.round((fanMax / 100) * 128);
  const printFeed = opts.speedMmS ? Math.round(opts.speedMmS * 60) : 1800;
  const lines = [";LAYER:" + i];
  if (cooling) {
    if (i === 0) lines.push("M106 S0");
    else if (i === 1) lines.push("M106 S" + fanHalf);
    else if (i === 2) lines.push("M106 S" + fanFull);
  }
  lines.push("G0 Z" + f(z) + " F480");
  let prev = null;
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
  for (const path of paths) {
    const isBridge = bridgeSet?.has(path) || false;
    if (isBridge && !bridging) {
      lines.push("M106 S255");
      bridging = true;
    } else if (!isBridge && bridging && cooling && i >= 2) {
      lines.push("M106 S" + fanFull);
      bridging = false;
    }
    const flowMult = isBridge ? 0.95 : path.flow ?? 1;
    const feed = isBridge ? 900 : i ? printFeed : 900;
    path.forEach(([x, y], j) => {
      if (
        !Number.isFinite(x + y) ||
        Math.abs(x) > w / 2 + 0.001 ||
        Math.abs(y) > d / 2 + 0.001
      )
        throw Error("Invalid toolpath");
      const cx = Math.min(w, Math.max(0, x + w / 2)),
        cy = Math.min(d, Math.max(0, y + d / 2));
      const move = " X" + f(cx) + " Y" + f(cy);
      if (!j) {
        const travel = prev ? Math.hypot(x - prev[0], y - prev[1]) : 0;
        const combed =
          combing &&
          prev &&
          travel <= 8 &&
          partContours &&
          insidePart((prev[0] + x) / 2, (prev[1] + y) / 2);
        if (prev && travel > 1.5 && retract > 0 && !combed) {
          lines.push("G1 E-" + retract.toFixed(6) + " F2400");
          if (zhop > 0) lines.push("G0 Z" + f(z + zhop) + " F480");
          retracted = true;
        }
        lines.push("G0" + move + " F4200");
        if (retracted) {
          if (zhop > 0) lines.push("G0 Z" + f(z) + " F480");
          lines.push("G1 E" + retract.toFixed(6) + " F2400");
          retracted = false;
        }
      } else {
        const length = Math.hypot(x - path[j - 1][0], y - path[j - 1][1]);
        lines.push(
          "G1" +
            move +
            " E" +
            (
              (length * 0.4 * layerH * flowMult) /
              (Math.PI * 0.875 ** 2)
            ).toFixed(6) +
            " F" +
            feed,
        );
      }
      prev = [x, y];
    });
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
