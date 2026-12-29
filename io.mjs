import {
  Box3,
  ExtrudeGeometry,
  Matrix4,
  Vector3,
} from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { part, packMesh, valid } from "./model.mjs";
import { parseSTEP, exportSTEP } from "./step.mjs";
export { exportSTEP };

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

const UNIT_TO_MM = {
  millimeter: 1,
  millimetre: 1,
  mm: 1,
  centimeter: 10,
  centimetre: 10,
  cm: 10,
  meter: 1000,
  metre: 1000,
  m: 1000,
  inch: 25.4,
  in: 25.4,
  foot: 304.8,
  ft: 304.8,
  micron: 0.001,
};

export function weldGeometry(positions, rawIndices) {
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

export function buildSolidPart(vertices, faces, name, color = "#47cdb6") {
  if (vertices.length < 12 || faces.length < 12)
    throw Error("Mesh contains too few triangles.");
  const box = new Box3().setFromArray(vertices);
  let size = box.getSize(new Vector3());
  let center = box.getCenter(new Vector3());
  if (
    !Number.isFinite(size.x + size.y + size.z) ||
    Math.min(size.x, size.y, size.z) <= 0
  )
    throw Error("Mesh has zero thickness or invalid coordinates.");
  let unitScale = 1;
  const maxDim = Math.max(size.x, size.y, size.z);
  if (maxDim < 1 && maxDim >= 0.0005) {
    // Likely metres -> convert to mm automatically.
    unitScale = 1000;
  } else if (maxDim > 1000 && maxDim <= 100000) {
    // Oversized mesh -> fit proportionally to 180 mm max extent.
    unitScale = 180 / maxDim;
  }
  const scaled = new Float32Array(vertices.length);
  for (let i = 0; i < vertices.length; i += 3) {
    scaled[i] = (vertices[i] - center.x) * unitScale;
    scaled[i + 1] = (vertices[i + 1] - center.y) * unitScale;
    scaled[i + 2] = (vertices[i + 2] - center.z) * unitScale;
  }
  size.multiplyScalar(unitScale);
  if (Math.max(size.x, size.y, size.z) > 1000)
    throw Error("Imported part exceeds the 1000 mm size limit.");
  if (Math.min(size.x, size.y, size.z) < 0.01)
    throw Error("Mesh has zero thickness or invalid coordinates.");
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
    w: Math.max(1, round3(size.x)),
    d: Math.max(1, round3(size.y)),
    h: Math.max(1, round3(size.z)),
    mesh64: packMesh(scaled, faces),
  };
  if (!valid({ version: 1, bed: "Prusa MK4S", parts: [out] }))
    throw Error("Imported mesh exceeds supported geometry limits.");
  return out;
}

function collectObjectMesh(obj) {
  obj.updateMatrixWorld(true);
  const positions = [];
  const tmp = new Vector3();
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
  return new Matrix4().set(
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

function parseModelObjects(xmlRaw, fallbackName, modelPath) {
  const xml = xmlRaw.replace(/<!--[\s\S]*?-->/g, "");
  const modelTag = xml.match(/<model\b([^>]*)>/i);
  const unitName = modelTag ? getAttr(modelTag[1], "unit").toLowerCase() : "";
  const unitScale = UNIT_TO_MM[unitName] ?? 1;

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
    const key = modelPath + "#" + id;
    const meshMatch = body.match(/<mesh\b[^>]*>([\s\S]*?)<\/mesh>/i);
    if (meshMatch) {
      const meshXml = meshMatch[1];
      const verts = [];
      for (const v of meshXml.matchAll(/<vertex\b([^>]*)\/?>/gi)) {
        verts.push(
          Number(getAttr(v[1], "x")) * unitScale,
          Number(getAttr(v[1], "y")) * unitScale,
          Number(getAttr(v[1], "z")) * unitScale,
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
      objectsMap.set(key, { type: "mesh", name, color, verts, faces });
    } else {
      const components = [];
      for (const c of body.matchAll(/<component\b([^>]*)\/?>/gi)) {
        const subPath = getAttr(c[1], "p:path");
        const normPath = subPath
          ? subPath.replace(/^\/+/, "").toLowerCase()
          : modelPath;
        components.push({
          objectid: getAttr(c[1], "objectid"),
          path: normPath,
          matrix: parse3MFTransform(getAttr(c[1], "transform")),
        });
      }
      if (components.length)
        objectsMap.set(key, { type: "comp", name, color, components });
    }
  }
  return { xml, unitScale, objectsMap };
}

function parse3MF(arrayBuffer, fallbackName) {
  const files = unzipSync(new Uint8Array(arrayBuffer));
  const filesByLower = new Map();
  for (const k of Object.keys(files))
    filesByLower.set(k.replace(/^\/+/, "").toLowerCase(), files[k]);
  const modelKey = [...filesByLower.keys()].find(
    (k) => k === "3d/3dmodel.model",
  );
  if (!modelKey) throw Error("Invalid 3MF archive: missing 3D/3dmodel.model.");

  const loadedModels = new Map();
  const allObjects = new Map();
  function ensureModel(lowerPath) {
    if (loadedModels.has(lowerPath)) return loadedModels.get(lowerPath);
    const bytes = filesByLower.get(lowerPath);
    if (!bytes) return null;
    const parsed = parseModelObjects(strFromU8(bytes), fallbackName, lowerPath);
    loadedModels.set(lowerPath, parsed);
    for (const [k, v] of parsed.objectsMap) allObjects.set(k, v);
    return parsed;
  }

  const root = ensureModel(modelKey);
  // Preload any external sub-model files referenced via p:path (OrcaSlicer/Bambu Studio format).
  for (const obj of [...allObjects.values()]) {
    if (obj.type === "comp") {
      for (const c of obj.components) {
        if (c.path !== modelKey) ensureModel(c.path);
      }
    }
  }

  function resolveObj(path, id, mat, outVerts, outFaces) {
    const entry = allObjects.get(path + "#" + id);
    if (!entry) return null;
    if (entry.type === "mesh") {
      const base = outVerts.length / 3;
      const v = new Vector3();
      for (let i = 0; i < entry.verts.length; i += 3) {
        v.set(entry.verts[i], entry.verts[i + 1], entry.verts[i + 2]);
        if (mat) v.applyMatrix4(mat);
        outVerts.push(v.x, v.y, v.z);
      }
      for (let i = 0; i < entry.faces.length; i++)
        outFaces.push(base + entry.faces[i]);
      return entry;
    }
    let lastInfo = entry;
    for (const c of entry.components) {
      if (c.path !== path) ensureModel(c.path);
      const next =
        mat && c.matrix
          ? mat.clone().multiply(c.matrix)
          : c.matrix || mat || null;
      const child = resolveObj(c.path, c.objectid, next, outVerts, outFaces);
      if (child && entry.name === fallbackName) lastInfo = child;
    }
    return lastInfo;
  }

  const buildMatch = root.xml.match(/<build\b[^>]*>([\s\S]*?)<\/build>/i);
  const items = [];
  if (buildMatch) {
    for (const it of buildMatch[1].matchAll(/<item\b([^>]*)\/?>/gi)) {
      const id = getAttr(it[1], "objectid");
      const mat = parse3MFTransform(getAttr(it[1], "transform"));
      if (mat && root.unitScale !== 1) {
        mat.elements[12] *= root.unitScale;
        mat.elements[13] *= root.unitScale;
        mat.elements[14] *= root.unitScale;
      }
      const verts = [],
        faces = [];
      const info = resolveObj(modelKey, id, mat, verts, faces);
      if (info && faces.length >= 12) items.push({ info, verts, faces });
    }
  }
  if (!items.length) {
    for (const [key] of allObjects) {
      const [p, id] = key.split("#");
      const verts = [],
        faces = [];
      const info = resolveObj(p, id, null, verts, faces);
      if (info && info.type === "mesh" && faces.length >= 12)
        items.push({ info, verts, faces });
    }
  }
  if (!items.length) throw Error("No printable mesh objects found in 3MF.");
  return items.map(({ info, verts, faces }, idx) => {
    const welded = weldGeometry(verts, faces);
    const label =
      info.name ||
      (items.length > 1 ? `${fallbackName} ${idx + 1}` : fallbackName);
    return buildSolidPart(welded.vertices, welded.faces, label, info.color);
  });
}

function parseSVG(arrayBuffer, fallbackName) {
  if (typeof DOMParser === "undefined")
    throw Error("SVG import requires a browser environment.");
  const text = new TextDecoder().decode(arrayBuffer);
  const data = new SVGLoader().parse(text);
  const positions = [];
  const tmp = new Vector3();
  for (const path of data.paths) {
    for (const shape of SVGLoader.createShapes(path)) {
      const g = new ExtrudeGeometry(shape, {
        depth: 4,
        curveSegments: 16,
        bevelEnabled: false,
      });
      const pos = g.attributes.position;
      const idx = g.index;
      const count = idx ? idx.count : pos.count;
      for (let i = 0; i < count; i++) {
        const k = idx ? idx.getX(i) : i;
        tmp.fromBufferAttribute(pos, k);
        // Flip Y from SVG screen coordinates to CAD Z-up XY plane
        positions.push(tmp.x, -tmp.y, tmp.z);
      }
      g.dispose();
    }
  }
  if (positions.length < 36)
    throw Error("No fillable closed shapes found in SVG.");
  const welded = weldGeometry(positions, null);
  return [buildSolidPart(welded.vertices, welded.faces, fallbackName)];
}

export function importMesh(filename, arrayBuffer) {
  const ext = (filename.split(".").pop() || "").toLowerCase();
  const baseName = filename.replace(/\.[^.]+$/, "").trim() || "Imported";
  if (ext === "3mf") return parse3MF(arrayBuffer, baseName);
  if (ext === "svg") return parseSVG(arrayBuffer, baseName);
  if (ext === "step" || ext === "stp")
    return parseSTEP(arrayBuffer, baseName, { weldGeometry, buildSolidPart });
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
  throw Error(
    "Unsupported file format. Use .stl, .obj, .3mf, .svg, or .step/.stp.",
  );
}

export function export3MF(project, objects, printMeta = {}) {
  if (!project?.parts?.length || !objects?.length)
    throw Error("Nothing to export.");
  const shrinkPct = Number(project.shrinkage) || 0;
  const xyScale = 1 + shrinkPct / 100;
  const hasMultiExt = project.parts.some((p) => (p.extruder || 1) > 1);
  const extruderMap = hasMultiExt
    ? project.parts
        .map((p, i) => `${i + 2}:${p.extruder || 1}`)
        .join(",")
    : "";
  const colorSwapsMeta =
    Array.isArray(project.colorSwaps) && project.colorSwaps.length
      ? project.colorSwaps.map((s) => `${s.zMm}:T${s.slot - 1}`).join(",")
      : "";
  const metaAll = {
    ...printMeta,
    ...(shrinkPct > 0 ? { XYShrinkagePercent: shrinkPct } : {}),
    ...(extruderMap ? { ExtruderMap: extruderMap } : {}),
    ...(colorSwapsMeta ? { ColorSwapsMm: colorSwapsMeta } : {}),
  };
  const extraMeta = Object.entries(metaAll)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(
      ([k, v]) =>
        `  <metadata name="${escXml(k)}">${escXml(String(v))}</metadata>`,
    )
    .join("\n");
  const materialsXml = project.parts
    .map((p, i) => {
      const slot = p.extruder || 1;
      const nm = hasMultiExt
        ? `Slot ${slot} - ${p.name || p.kind + " " + (i + 1)}`
        : `Part ${i + 1}`;
      return `      <base name="${escXml(nm)}" displaycolor="${normalizeColor(p.color).toUpperCase()}FF"/>`;
    })
    .join("\n");
  const objBlocks = [];
  const itemBlocks = [];
  const tmp = new Vector3();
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
      rawPos[k * 3] = tmp.x * xyScale;
      rawPos[k * 3 + 1] = tmp.y * xyScale;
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
    `  <metadata name="Application">Omega 3D Print Studio Pro 1.0.0</metadata>\n` +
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
