import { Box3 } from "three";
import C from "clipper-lib";
import { beds, mesh, check, valid } from "./model.mjs";
const S = 10000;
// Keep a conservative Z range per contiguous block. Sparse layers skip
// entire blocks without allocating a per-layer copy of each triangle.
const block = 128 * 9;
function ranges(a) {
  if (a.length < 900000) return null;
  const bounds = new Float32Array(2 * Math.ceil(a.length / block));
  for (let start = 0, k = 0; start < a.length; start += block) {
    let lo = Infinity,
      hi = -Infinity;
    for (let j = start + 2; j < Math.min(start + block, a.length); j += 3) {
      lo = Math.min(lo, a[j]);
      hi = Math.max(hi, a[j]);
    }
    bounds[k++] = lo;
    bounds[k++] = hi;
  }
  return bounds;
}
export function prepare(project, step) {
  if (!valid(project)) throw Error("Invalid project");
  const bed = beds[project.bed],
    resin = bed[3] === "Resin";
  if (
    !Number.isFinite(step) ||
    step < (resin ? 0.025 : 0.1) ||
    step > (resin ? 0.1 : 0.3)
  )
    throw Error("Invalid layer height");
  const objects = project.parts.map(mesh);
  const status = check(objects, bed);
  if (status !== "Within build volume") throw Error(status);
  const heights = objects.map((o) => new Box3().setFromObject(o, true).max.z);
  const count = Math.round(Math.max(...heights) / step);
  if (count * step > bed[2] + 1e-6) throw Error("Last layer exceeds Z limit");
  const triangles = objects.map((obj, index) => {
    const g = obj.geometry.applyMatrix4(obj.matrixWorld);
    const a = (g.index ? g.toNonIndexed() : g).attributes.position.array;
    return { a, bounds: ranges(a), layers: Math.round(heights[index] / step) };
  });
  return { bed, resin, step, count, triangles };
}
// Intersect the actual transformed triangles, sampling halfway through each layer.
function section(a, z, bounds) {
  const links = new Map(),
    loops = [];
  function link(p, q) {
    const key = p.X + "," + p.Y;
    if (!links.has(key)) links.set(key, []);
    links.get(key).push(q);
  }
  for (let i = 0; i < a.length; i += 9) {
    if (bounds && i % block === 0) {
      const k = 2 * (i / block);
      if (z < bounds[k] || z >= bounds[k + 1]) {
        i += block - 9;
        continue;
      }
    }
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
function inset(paths, mm) {
  const offset = new C.ClipperOffset(2, 100),
    result = [];
  offset.AddPaths(paths, C.JoinType.jtRound, C.EndType.etClosedPolygon);
  offset.Execute(result, -mm * S);
  return result;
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
export function layer(job, i, infill = 20) {
  const { triangles, step, resin, count } = job;
  if (
    !Number.isInteger(i) ||
    i < 0 ||
    i >= count ||
    !Number.isFinite(infill) ||
    infill < 0 ||
    infill > 100
  )
    throw Error("Invalid layer settings");
  return triangles.flatMap(({ a, layers, bounds }) => {
    if (i >= layers) return [];
    const contours = section(a, (i + 0.5) * step, bounds);
    if (!contours.length)
      throw Error("Empty layer " + (i + 1) + ". Try a different layer height.");
    const mm = (path) => path.map((p) => [p.X / S, p.Y / S]);
    if (resin) return contours.map(mm);
    const walls = [...inset(contours, 0.2), ...inset(contours, 0.6)].map(
      (path) => mm([...path, path[0]]),
    );
    if (!walls.length) throw Error("No printable walls at layer " + (i + 1));
    const density = i < 3 || i >= layers - 3 ? 100 : infill;
    const fill = density
      ? hatch(inset(contours, 0.96), (S * 40) / density, i % 2)
      : [];
    return walls.concat(fill.map(mm));
  });
}
export function gcode(job, i, paths) {
  const [w, d] = job.bed;
  const f = (x) => x.toFixed(4);
  const lines = [";LAYER:" + i, "G0 Z" + f((i + 1) * job.step) + " F480"];
  for (const path of paths) {
    path.forEach(([x, y], j) => {
      if (!Number.isFinite(x + y) || Math.abs(x) > w / 2 || Math.abs(y) > d / 2)
        throw Error("Invalid toolpath");
      const move = " X" + f(x + w / 2) + " Y" + f(y + d / 2);
      if (!j) lines.push("G0" + move + " F4200");
      else {
        const length = Math.hypot(x - path[j - 1][0], y - path[j - 1][1]);
        lines.push(
          "G1" +
            move +
            " E" +
            ((length * 0.4 * job.step) / (Math.PI * 0.875 ** 2)).toFixed(6) +
            " F" +
            (i ? 1800 : 900),
        );
      }
    });
  }
  return lines.join("\n") + "\n";
}
