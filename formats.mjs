import { catalog } from "./catalog.mjs";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { Matrix4, Vector3, Box3 } from "three";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { mesh, beds, valid } from "./model.mjs";
import { fromTriangles, importSTL, maxBytes } from "./stl.mjs";

export function to3MF(project) {
  return zipSync(plateFiles(project));
}
export function plateFiles(project, makeMesh = mesh) {
  if (!valid(project) || !project.parts.length)
    throw Error("Select a nonempty plate.");
  const [w, d] = beds[project.bed];
  const { x = 0, y = 0 } = catalog.get(project.bed) ?? {};
  const cx = w / 2 + x,
    cy = d / 2 + y;
  const palette = [...new Set(project.parts.map((o) => o.color))];
  const colors = palette
    .map(
      (c, i) =>
        '<base name="Filament ' +
        (i + 1) +
        '" displaycolor="' +
        c.toUpperCase() +
        '"/>',
    )
    .join("");
  let total = 0;
  const objects = project.parts
    .map((o, i) => {
      const m = makeMesh(o),
        g = m.geometry.applyMatrix4(m.matrixWorld);
      const pos = g.attributes.position,
        n = g.index?.count ?? pos.count;
      total += n / 3;
      if (total > 2_000_000)
        throw Error("3MF limit is 2 million triangles per plate.");
      if (o.packed) {
        const chunks = [];
        let chunk =
          '<object id="' +
          (i + 2) +
          '" type="model" pid="1" pindex="' +
          palette.indexOf(o.color) +
          '"><mesh><vertices>';
        function append(tag) {
          chunk += tag;
          if (chunk.length >= 524288) {
            chunks.push([chunk, ""].join(""));
            chunk = "";
          }
        }
        for (let j = 0; j < pos.count; j++)
          append(
            `<vertex x="${pos.getX(j) + cx}" y="${pos.getY(j) + cy}" z="${pos.getZ(j)}"/>`,
          );
        append("</vertices><triangles>");
        const f = g.index.array;
        for (let j = 0; j < n; j += 3)
          append(`<triangle v1="${f[j]}" v2="${f[j + 1]}" v3="${f[j + 2]}"/>`);
        chunks.push(chunk + "</triangles></mesh></object>");
        return chunks.join("");
      }
      const ids = new Map(),
        verts = [],
        faces = [];
      for (let j = 0; j < n; j++) {
        const v = new Vector3().fromBufferAttribute(
          pos,
          g.index ? g.index.getX(j) : j,
        );
        const xyz = [v.x + cx, v.y + cy, v.z].map((t) => t.toFixed(6));
        const k = xyz.join(",");
        if (!ids.has(k)) {
          ids.set(k, ids.size);
          verts.push(
            '<vertex x="' +
              xyz[0] +
              '" y="' +
              xyz[1] +
              '" z="' +
              xyz[2] +
              '"/>',
          );
        }
        faces.push(ids.get(k));
      }
      let tris = "";
      for (let j = 0; j < n; j += 3)
        tris +=
          '<triangle v1="' +
          faces[j] +
          '" v2="' +
          faces[j + 1] +
          '" v3="' +
          faces[j + 2] +
          '"/>';
      return (
        '<object id="' +
        (i + 2) +
        '" type="model" pid="1" pindex="' +
        palette.indexOf(o.color) +
        '"><mesh><vertices>' +
        verts.join("") +
        "</vertices><triangles>" +
        tris +
        "</triangles></mesh></object>"
      );
    })
    .join("");
  const items = project.parts
    .map((_, i) => '<item objectid="' + (i + 2) + '"/>')
    .join("");
  return {
    "[Content_Types].xml": strToU8(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>',
    ),
    "_rels/.rels": strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>',
    ),
    "3D/3dmodel.model": strToU8(
      '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><basematerials id="1">' +
        colors +
        "</basematerials>" +
        objects +
        "</resources><build>" +
        items +
        "</build></model>",
    ),
  };
}
function read3mf(buffer) {
  let candidates = 0;
  const files = unzipSync(new Uint8Array(buffer), {
    filter: (f) =>
      /\.model$/i.test(f.name) &&
      f.originalSize <= maxBytes &&
      ++candidates === 1,
  });
  if (candidates !== 1 || Object.keys(files).length !== 1)
    throw Error("Choose a single-model Core 3MF up to 24 MB uncompressed.");
  const text = strFromU8(Object.values(files)[0]);
  if (/<!DOCTYPE/i.test(text)) throw Error("Unsupported XML.");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const all = (node, tag) => Array.from(node.getElementsByTagNameNS("*", tag));
  const attr = (node, k) => node.getAttribute(k);
  const root = doc.documentElement,
    unit = attr(root, "unit") || "millimeter";
  const scale = {
    millimeter: 1,
    inch: 25.4,
    meter: 1000,
    centimeter: 10,
    micron: 0.001,
    foot: 304.8,
  }[unit];
  if (root.localName !== "model" || !Number.isFinite(scale))
    throw Error("Invalid 3MF model or units.");
  const lookup = (tag) =>
    new Map(all(root, tag).map((el) => [attr(el, "id"), el]));
  const models = lookup("object"),
    palettes = lookup("basematerials"),
    parts = [];
  let total = 0,
    visits = 0;
  function visit(item, parent, depth) {
    if (++visits > 500 || depth > 16 || parts.length >= 50)
      throw Error("Too many 3MF components.");
    const obj = models.get(attr(item, "objectid"));
    if (!obj) throw Error("Missing 3MF object.");
    const mat = parent.clone();
    if (attr(item, "transform")) {
      const v = attr(item, "transform").trim().split(/\s+/).map(Number);
      if (v.length !== 12 || !v.every(Number.isFinite))
        throw Error("Invalid transform.");
      mat.multiply(
        new Matrix4().fromArray([
          ...v.slice(0, 3),
          0,
          ...v.slice(3, 6),
          0,
          ...v.slice(6, 9),
          0,
          ...v.slice(9),
          1,
        ]),
      );
    }
    const children = all(obj, "component");
    if (children.length) {
      for (const c of children) visit(c, mat, depth + 1);
      return;
    }
    const triangles = all(obj, "triangle");
    total += triangles.length;
    if (total > 100000) throw Error("Too many triangles.");
    const vertices = all(obj, "vertex").map((el) =>
      new Vector3(...["x", "y", "z"].map((k) => parseFloat(attr(el, k))))
        .applyMatrix4(mat)
        .multiplyScalar(scale),
    );
    const points = [];
    for (const tri of triangles)
      for (const k of ["v1", "v2", "v3"]) {
        const v = vertices[parseInt(attr(tri, k), 10)];
        if (!v) throw Error("Invalid 3MF triangle.");
        points.push(v.x, v.y, v.z);
      }
    const palette = palettes.get(attr(obj, "pid"));
    const color =
      palette &&
      all(palette, "base")
        [+attr(obj, "pindex")]?.getAttribute("displaycolor")
        ?.slice(0, 7);
    parts.push({ points, color });
  }
  for (const item of all(root, "item")) visit(item, new Matrix4(), 0);
  return parts;
}
function step(buffer) {
  return new Promise((resolve, reject) => {
    const worker = new Worker("step.js");
    function stop() {
      clearTimeout(timer);
      worker.terminate();
    }
    const timer = setTimeout(() => {
      stop();
      reject(Error("STEP conversion timed out."));
    }, 60000);
    worker.onerror = () => {
      stop();
      reject(Error("STEP engine unavailable."));
    };
    worker.onmessage = ({ data }) => {
      stop();
      if (data.error) reject(Error(data.error));
      else resolve(data.parts);
    };
    worker.postMessage(buffer, [buffer]);
  });
}
export async function importModels(kernel, name, buffer) {
  const ext = name.split(".").pop().toLowerCase();
  if (ext === "stl") return [importSTL(kernel, buffer)];
  if (buffer.byteLength > maxBytes) throw Error("Model exceeds 24 MB.");
  let raw = [];
  if (ext === "3mf") raw = read3mf(buffer);
  else if (ext === "step" || ext === "stp") raw = await step(buffer);
  else if (ext === "obj") {
    const group = new OBJLoader().parse(new TextDecoder().decode(buffer));
    const positions = [];
    group.traverse((obj) => {
      if (obj.isMesh)
        for (const value of obj.geometry.attributes.position.array) {
          if (positions.length >= 900000)
            throw Error("Too many OBJ triangles.");
          positions.push(value);
        }
    });
    raw = [{ points: positions }];
  } else throw Error("Choose STL, OBJ, STEP or Core 3MF.");
  if (!raw.length || raw.length > 50) throw Error("Expected 1–50 mesh bodies.");
  const bounds = new Box3();
  const parts = raw.map(({ points, color }) => {
    const box = new Box3().setFromArray(points);
    bounds.union(box);
    const center = box.getCenter(new Vector3());
    const p = fromTriangles(kernel, points);
    if (/^#[0-9a-f]{6}$/i.test(color)) p.color = color.toLowerCase();
    return { ...p, x: center.x, y: center.y, z: box.min.z };
  });
  const c = bounds.getCenter(new Vector3());
  for (const o of parts) {
    o.x -= c.x;
    o.y -= c.y;
    o.z -= bounds.min.z;
  }
  return parts;
}
