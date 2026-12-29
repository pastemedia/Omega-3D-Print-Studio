import * as T from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { part, packMesh, valid } from "./model.mjs";

const round3 = (n) => Math.round(n * 1000) / 1000 || 0;
const escXml = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function unescXml(s) {
  return String(s)
    .replaceAll("&quot;", '"')
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");
}

function getAttr(tag, name) {
  const m = tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`, "i"));
  return m ? unescXml(m[1]) : "";
}

function normalizeColor(c) {
  if (!c) return "#47cdb6";
  const m = c.trim().match(/^#?([0-9a-f]{6})([0-9a-f]{2})?$/i);
  return m ? "#" + m[1].toLowerCase() : "#47cdb6";
}

function weldGeometry(positions, rawIndices) {
  const map = new Map();
  const verts = [];
  const faces = [];
  const addVert = (x, y, z) => {
    const key =
      Math.round(x * 10000) +
      "," +
      Math.round(y * 10000) +
      "," +
      Math.round(z * 10000);
    let id = map.get(key);
    if (id === undefined) {
      id = verts.length / 3;
      if (id >= 100000)
        throw Error("Imported mesh exceeds 100,000 unique vertices.");
      map.set(key, id);
      verts.push(x, y, z);
    }
    return id;
  };
  const triCount = rawIndices ? rawIndices.length / 3 : positions.length / 9;
  if (triCount > 200000)
    throw Error("Imported mesh exceeds 200,000 triangles.");
  for (let i = 0; i < triCount; i++) {
    const ia = rawIndices ? rawIndices[i * 3] * 3 : i * 9;
    const ib = rawIndices ? rawIndices[i * 3 + 1] * 3 : i * 9 + 3;
    const ic = rawIndices ? rawIndices[i * 3 + 2] * 3 : i * 9 + 6;
    const a = addVert(positions[ia], positions[ia + 1], positions[ia + 2]);
    const b = addVert(positions[ib], positions[ib + 1], positions[ib + 2]);
    const c = addVert(positions[ic], positions[ic + 1], positions[ic + 2]);
    if (a !== b && b !== c && a !== c) faces.push(a, b, c);
  }
  return {
    vertices: new Float32Array(verts),
    faces: new Uint32Array(faces),
  };
}

function buildSolidPart(vertices, faces, name, color = "#47cdb6") {
  if (vertices.length < 12 || faces.length < 12)
    throw Error("Mesh contains too few triangles.");
  const box = new T.Box3().setFromArray(vertices);
  const size = box.getSize(new T.Vector3());
  const center = box.getCenter(new T.Vector3());
  if (
    !Number.isFinite(size.x + size.y + size.z) ||
    Math.min(size.x, size.y, size.z) < 0.01
  )
    throw Error("Mesh has zero thickness or invalid coordinates.");
  if (Math.max(size.x, size.y, size.z) > 1000)
    throw Error("Imported part exceeds the 1000 mm size limit.");
  if (Math.min(size.x, size.y, size.z) < 1)
    throw Error("Imported part must be at least 1 mm on each axis.");
  const centered = new Float32Array(vertices.length);
  for (let i = 0; i < vertices.length; i += 3) {
    centered[i] = vertices[i] - center.x;
    centered[i + 1] = vertices[i + 1] - center.y;
    centered[i + 2] = vertices[i + 2] - center.z;
  }
  const cleanName = (name || "Imported")
    .replace(/\.[^.]+$/, "")
    .trim()
    .slice(0, 80);
  const out = {
    ...part("Solid"),
    ...(cleanName ? { name: cleanName } : {}),
    color: normalizeColor(color),
    x: 0,
    y: 0,
    z: 0,
    w: round3(size.x),
    d: round3(size.y),
    h: round3(size.z),
    mesh64: packMesh(centered, faces),
  };
  if (!valid({ version: 1, bed: "Prusa MK4S", parts: [out] }))
    throw Error("Imported mesh exceeds supported geometry limits.");
  return out;
}

function collectObjectMesh(obj) {
  obj.updateMatrixWorld(true);
  const positions = [];
  const tmp = new T.Vector3();
  obj.traverse((child) => {
    if (!child.isMesh || !child.geometry?.attributes?.position) return;
    const g = child.geometry;
    const pos = g.attributes.position;
    const idx = g.index;
    const count = idx ? idx.count : pos.count;
    for (let i = 0; i < count; i++) {
      const k = idx ? idx.getX(i) : i;
      tmp.fromBufferAttribute(pos, k).applyMatrix4(child.matrixWorld);
      positions.push(tmp.x, tmp.y, tmp.z);
    }
  });
  return positions;
}

function parse3MFTransform(str) {
  if (!str) return null;
  const nums = str.trim().split(/\s+/).map(Number);
  if (nums.length !== 12 || nums.some((n) => !Number.isFinite(n))) return null;
  // 3MF 3x4 affine row-major -> Three.js Matrix4
  return new T.Matrix4().set(
    nums[0],
    nums[3],
    nums[6],
    nums[9],
    nums[1],
    nums[4],
    nums[7],
    nums[10],
    nums[2],
    nums[5],
    nums[8],
    nums[11],
    0,
    0,
    0,
    1,
  );
}

function parse3MF(arrayBuffer, fallbackName) {
  const files = unzipSync(new Uint8Array(arrayBuffer));
  const modelKey = Object.keys(files).find(
    (k) => k.toLowerCase() === "3d/3dmodel.model",
  );
  if (!modelKey) throw Error("Invalid 3MF archive: missing 3D/3dmodel.model.");
  const xml = strFromU8(files[modelKey]);

  const palettes = new Map();
  for (const m of xml.matchAll(
    /<basematerials\b([^>]*)>([\s\S]*?)<\/basematerials>/gi,
  )) {
    const pid = getAttr(m[1], "id");
    const colors = [];
    for (const b of m[2].matchAll(/<base\b([^>]*)\/?>/gi))
      colors.push(normalizeColor(getAttr(b[1], "displaycolor")));
    palettes.set(pid, colors);
  }
  for (const m of xml.matchAll(
    /<(?:m:)?colorgroup\b([^>]*)>([\s\S]*?)<\/(?:m:)?colorgroup>/gi,
  )) {
    const pid = getAttr(m[1], "id");
    const colors = [];
    for (const b of m[2].matchAll(/<(?:m:)?color\b([^>]*)\/?>/gi))
      colors.push(normalizeColor(getAttr(b[1], "color")));
    palettes.set(pid, colors);
  }

  const objectsMap = new Map();
  for (const m of xml.matchAll(/<object\b([^>]*)>([\s\S]*?)<\/object>/gi)) {
    const attrs = m[1];
    const body = m[2];
    const id = getAttr(attrs, "id");
    const name = getAttr(attrs, "name") || fallbackName;
    const pid = getAttr(attrs, "pid");
    const pindex = Number(getAttr(attrs, "pindex") || "0");
    const color = palettes.get(pid)?.[pindex] || "#47cdb6";
    const meshMatch = body.match(/<mesh\b[^>]*>([\s\S]*?)<\/mesh>/i);
    if (meshMatch) {
      const meshXml = meshMatch[1];
      const verts = [];
      for (const v of meshXml.matchAll(/<vertex\b([^>]*)\/?>/gi)) {
        verts.push(
          Number(getAttr(v[1], "x")),
          Number(getAttr(v[1], "y")),
          Number(getAttr(v[1], "z")),
        );
      }
      const faces = [];
      for (const t of meshXml.matchAll(/<triangle\b([^>]*)\/?>/gi)) {
        faces.push(
          Number(getAttr(t[1], "v1")),
          Number(getAttr(t[1], "v2")),
          Number(getAttr(t[1], "v3")),
        );
      }
      objectsMap.set(id, { type: "mesh", name, color, verts, faces });
    } else {
      const components = [];
      for (const c of body.matchAll(/<component\b([^>]*)\/?>/gi)) {
        components.push({
          objectid: getAttr(c[1], "objectid"),
          matrix: parse3MFTransform(getAttr(c[1], "transform")),
        });
      }
      if (components.length)
        objectsMap.set(id, { type: "comp", name, color, components });
    }
  }

  function resolveObj(id, mat, outVerts, outFaces) {
    const entry = objectsMap.get(id);
    if (!entry) return null;
    if (entry.type === "mesh") {
      const base = outVerts.length / 3;
      const v = new T.Vector3();
      for (let i = 0; i < entry.verts.length; i += 3) {
        v.set(entry.verts[i], entry.verts[i + 1], entry.verts[i + 2]);
        if (mat) v.applyMatrix4(mat);
        outVerts.push(v.x, v.y, v.z);
      }
      for (let i = 0; i < entry.faces.length; i++)
        outFaces.push(base + entry.faces[i]);
      return entry;
    }
    for (const c of entry.components) {
      const next =
        mat && c.matrix
          ? mat.clone().multiply(c.matrix)
          : c.matrix || mat || null;
      resolveObj(c.objectid, next, outVerts, outFaces);
    }
    return entry;
  }

  const buildMatch = xml.match(/<build\b[^>]*>([\s\S]*?)<\/build>/i);
  const items = [];
  if (buildMatch) {
    for (const it of buildMatch[1].matchAll(/<item\b([^>]*)\/?>/gi)) {
      const id = getAttr(it[1], "objectid");
      const mat = parse3MFTransform(getAttr(it[1], "transform"));
      const verts = [],
        faces = [];
      const info = resolveObj(id, mat, verts, faces);
      if (info && faces.length >= 12) items.push({ info, verts, faces });
    }
  }
  if (!items.length) {
    for (const [id] of objectsMap) {
      const verts = [],
        faces = [];
      const info = resolveObj(id, null, verts, faces);
      if (info && info.type === "mesh" && faces.length >= 12)
        items.push({ info, verts, faces });
    }
  }
  if (!items.length) throw Error("No printable mesh objects found in 3MF.");
  return items.map(({ info, verts, faces }, idx) => {
    const welded = weldGeometry(verts, faces);
    const label =
      info.name || (items.length > 1 ? `${fallbackName} ${idx + 1}` : fallbackName);
    return buildSolidPart(welded.vertices, welded.faces, label, info.color);
  });
}

export function importMesh(filename, arrayBuffer) {
  const ext = (filename.split(".").pop() || "").toLowerCase();
  const baseName = filename.replace(/\.[^.]+$/, "").trim() || "Imported";
  if (ext === "3mf") return parse3MF(arrayBuffer, baseName);
  if (ext === "stl") {
    const g = new STLLoader().parse(arrayBuffer);
    const pos = g.attributes?.position?.array;
    if (!pos || pos.length < 36) throw Error("Invalid or empty STL file.");
    const welded = weldGeometry(pos, g.index ? g.index.array : null);
    g.dispose();
    return [buildSolidPart(welded.vertices, welded.faces, baseName)];
  }
  if (ext === "obj") {
    const text = new TextDecoder().decode(arrayBuffer);
    const group = new OBJLoader().parse(text);
    const pos = collectObjectMesh(group);
    if (pos.length < 36) throw Error("Invalid or empty OBJ file.");
    const welded = weldGeometry(pos, null);
    return [buildSolidPart(welded.vertices, welded.faces, baseName)];
  }
  throw Error("Unsupported file format. Use .stl, .obj, or .3mf.");
}

export function export3MF(project, objects, printMeta = {}) {
  if (!project?.parts?.length || !objects?.length)
    throw Error("Nothing to export.");
  const extraMeta = Object.entries(printMeta)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(
      ([k, v]) =>
        `  <metadata name="${escXml(k)}">${escXml(String(v))}</metadata>`,
    )
    .join("\n");
  const materialsXml = project.parts
    .map(
      (p, i) =>
        `      <base name="Part ${i + 1}" displaycolor="${normalizeColor(p.color).toUpperCase()}FF"/>`,
    )
    .join("\n");
  const objBlocks = [];
  const itemBlocks = [];
  const tmp = new T.Vector3();
  objects.forEach((meshObj, i) => {
    const p = project.parts[i];
    meshObj.updateMatrixWorld(true);
    const g = meshObj.geometry;
    const posAttr = g.attributes.position;
    const idxAttr = g.index;
    const count = idxAttr ? idxAttr.count : posAttr.count;
    const rawPos = new Float32Array(count * 3);
    for (let k = 0; k < count; k++) {
      const vi = idxAttr ? idxAttr.getX(k) : k;
      tmp.fromBufferAttribute(posAttr, vi).applyMatrix4(meshObj.matrixWorld);
      rawPos[k * 3] = tmp.x;
      rawPos[k * 3 + 1] = tmp.y;
      rawPos[k * 3 + 2] = tmp.z;
    }
    const { vertices, faces } = weldGeometry(rawPos, null);
    const id = i + 2;
    const label = escXml(p.name || `${p.kind} ${i + 1}`);
    const vLines = [];
    for (let v = 0; v < vertices.length; v += 3)
      vLines.push(
        `          <vertex x="${vertices[v].toFixed(4)}" y="${vertices[v + 1].toFixed(4)}" z="${vertices[v + 2].toFixed(4)}"/>`,
      );
    const tLines = [];
    for (let f = 0; f < faces.length; f += 3)
      tLines.push(
        `          <triangle v1="${faces[f]}" v2="${faces[f + 1]}" v3="${faces[f + 2]}"/>`,
      );
    objBlocks.push(
      `    <object id="${id}" name="${label}" type="model" pid="1" pindex="${i}">\n` +
        `      <mesh>\n` +
        `        <vertices>\n${vLines.join("\n")}\n        </vertices>\n` +
        `        <triangles>\n${tLines.join("\n")}\n        </triangles>\n` +
        `      </mesh>\n` +
        `    </object>`,
    );
    itemBlocks.push(`    <item objectid="${id}"/>`);
  });

  const modelXml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n` +
    `  <metadata name="Application">Omega 3D Print Studio Pro 0.5.0</metadata>\n` +
    (extraMeta ? extraMeta + "\n" : "") +
    `  <resources>\n` +
    `    <basematerials id="1">\n${materialsXml}\n    </basematerials>\n` +
    `${objBlocks.join("\n")}\n` +
    `  </resources>\n` +
    `  <build>\n${itemBlocks.join("\n")}\n  </build>\n` +
    `</model>\n`;

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n` +
    `  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n` +
    `  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n` +
    `</Types>\n`;

  const rels =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n` +
    `  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n` +
    `</Relationships>\n`;

  return zipSync(
    {
      "[Content_Types].xml": strToU8(contentTypes),
      "_rels/.rels": strToU8(rels),
      "3D/3dmodel.model": strToU8(modelXml),
    },
    { level: 6 },
  );
}
