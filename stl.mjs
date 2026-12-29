import { denseSTL } from "./dense.mjs";
import { repair } from "./repair.mjs";
import { Box3, Vector3 } from "three";
import { part, valid } from "./model.mjs";
export const maxBytes = 24_000_000;
const maxTriangles = 100000;
function positions(buffer) {
  if (!buffer.byteLength || buffer.byteLength > maxBytes)
    throw Error("Choose an STL up to 24 MB.");
  const reader = new DataView(buffer);
  const count = buffer.byteLength >= 84 ? reader.getUint32(80, true) : 0;
  if (buffer.byteLength === 84 + count * 50) {
    if (count < 4 || count > maxTriangles)
      throw Error("Expected 4 to 100,000 triangles.");
    const points = new Float32Array(count * 9);
    for (let i = 0; i < count; i++)
      for (let j = 0; j < 9; j++)
        points[9 * i + j] = reader.getFloat32(96 + i * 50 + j * 4, true);
    return points;
  }
  const text = new TextDecoder().decode(buffer);
  if (!/^\s*solid\b/i.test(text) || text.includes("\0"))
    throw Error("Invalid or truncated STL.");
  const points = [];
  let state = "solid";
  for (const [line] of text.matchAll(/[^\r\n]+/g)) {
    if (line.length > 4096) throw Error("STL line exceeds 4096 characters.");
    const s = line.trim().toLowerCase();
    if (!s) continue;
    if (state === "solid" && /^solid\b/.test(s)) state = "facet";
    else if (state === "facet" && /^endsolid\b/.test(s)) state = "solid";
    else if (state === "facet" && /^facet\s+normal\s/.test(s)) state = "outer";
    else if (state === "outer" && /^outer\s+loop$/.test(s)) state = "vertex";
    else if (state === "vertex" && s.startsWith("vertex")) {
      const fields = s.split(/\s+/);
      if (fields.length !== 4 || fields[0] !== "vertex")
        throw Error("Malformed STL vertex.");
      points.push(...fields.slice(1).map(Number));
      if (points.length > maxTriangles * 9)
        throw Error("Maximum 100,000 triangles.");
      if (points.length % 9 === 0) state = "endloop";
    } else if (state === "endloop" && s === "endloop") state = "endfacet";
    else if (state === "endfacet" && s === "endfacet") state = "facet";
    else throw Error("Malformed ASCII STL.");
  }
  if (state !== "solid" || points.length < 36) throw Error("Incomplete STL.");
  return Float32Array.from(points);
}
export function importSTL(kernel, buffer) {
  if (buffer.byteLength >= 84) {
    const count = new DataView(buffer).getUint32(80, true);
    if (count > maxTriangles && 84 + 50 * count === buffer.byteLength)
      return { ...part("Solid"), ...denseSTL(buffer) };
  }
  return fromTriangles(kernel, positions(buffer));
}
export function fromTriangles(kernel, input) {
  const { points, removed, flipped, patched } = repair(input);
  if (!points.every(Number.isFinite))
    throw Error("STL contains invalid coordinates.");
  const bounds = new Box3().setFromArray(points),
    size = bounds.getSize(new Vector3()),
    center = bounds.getCenter(new Vector3());
  if (Math.min(...size) < 1 || Math.max(...size) > 1000)
    throw Error("Dimensions must be 1–1000 mm. Check STL units.");
  for (let i = 0; i < points.length; i += 3) {
    points[i] -= center.x;
    points[i + 1] -= center.y;
    points[i + 2] -= center.z;
  }
  let solid;
  try {
    const mesh = new kernel.Mesh({
      numProp: 3,
      vertProperties: points,
      triVerts: Uint32Array.from({ length: points.length / 3 }, (_, i) => i),
    });
    solid = new kernel.Manifold(mesh.merge());
    if (solid.isEmpty() || !(solid.volume() > 0)) throw Error();
  } catch {
    solid?.delete();
    throw Error(
      "A closed, outward-facing mesh is required. Check open edges and face orientation.",
    );
  }
  try {
    const data = solid.getMesh();
    const vertices = [],
      faces = [],
      lookup = new Map();
    for (const index of data.triVerts) {
      const xyz = data.vertProperties.subarray(index * 3, index * 3 + 3),
        key = xyz.join(",");
      if (!lookup.has(key)) {
        lookup.set(key, vertices.length / 3);
        vertices.push(...xyz);
      }
      faces.push(lookup.get(key));
    }
    const o = {
      ...part("Solid"),
      vertices,
      removed,
      flipped,
      patched,
      faces,
      w: size.x,
      d: size.y,
      h: size.z,
    };
    if (!valid({ version: 1, bed: "Prusa MK4S", parts: [o] }))
      throw Error("Simplify the mesh to 50,000 vertices or fewer.");
    return o;
  } finally {
    solid.delete();
  }
}
export function measures(g) {
  const p = g.attributes.position,
    index = g.index,
    n = index?.count ?? p.count;
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    cross = new Vector3();
  let volume = 0,
    area = 0;
  const point = (v, i) => v.fromBufferAttribute(p, index ? index.getX(i) : i);
  for (let i = 0; i < n; i += 3) {
    point(a, i);
    point(b, i + 1);
    point(c, i + 2);
    cross.crossVectors(b.sub(a), c.sub(a));
    volume += a.dot(cross) / 6;
    area += cross.length() / 2;
  }
  return { triangles: n / 3, volume: Math.abs(volume), area };
}
