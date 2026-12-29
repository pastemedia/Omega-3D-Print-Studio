import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  Path,
  Shape,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import { deflateSync, inflateSync } from "fflate";
const meshCache = new WeakMap();
function toBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function fromBase64(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function packMesh(vertices, faces) {
  const v =
    vertices instanceof Float32Array ? vertices : new Float32Array(vertices);
  const vertCount = v.length / 3;
  const faceCount = faces.length / 3;
  const indexBytes = vertCount < 65536 ? 2 : 4;
  const vBytes = v.byteLength;
  const fBytes = faces.length * indexBytes;
  const buf = new ArrayBuffer(12 + vBytes + fBytes);
  const view = new DataView(buf);
  view.setUint32(0, vertCount, true);
  view.setUint32(4, faceCount, true);
  view.setUint32(8, indexBytes, true);
  new Uint8Array(buf, 12, vBytes).set(
    new Uint8Array(v.buffer, v.byteOffset, vBytes),
  );
  if (indexBytes === 2) new Uint16Array(buf, 12 + vBytes, faces.length).set(faces);
  else new Uint32Array(buf, 12 + vBytes, faces.length).set(faces);
  return toBase64(deflateSync(new Uint8Array(buf), { level: 6 }));
}
export function unpackMesh(o) {
  if (meshCache.has(o)) return meshCache.get(o);
  let res;
  if (typeof o?.mesh64 === "string") {
    const raw = inflateSync(fromBase64(o.mesh64));
    if (raw.byteLength < 12) throw Error("Corrupt mesh data");
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const vertCount = view.getUint32(0, true);
    const faceCount = view.getUint32(4, true);
    const indexBytes = view.getUint32(8, true);
    if (
      (indexBytes !== 2 && indexBytes !== 4) ||
      vertCount > 100000 ||
      faceCount > 200000
    )
      throw Error("Unsupported mesh dimensions");
    const vBytes = vertCount * 12;
    const fBytes = faceCount * 3 * indexBytes;
    if (raw.byteLength !== 12 + vBytes + fBytes) throw Error("Truncated mesh");
    const vSlice = raw.slice(12, 12 + vBytes);
    const fSlice = raw.slice(12 + vBytes, 12 + vBytes + fBytes);
    const vertices = new Float32Array(vSlice.buffer);
    const faces =
      indexBytes === 2
        ? Uint32Array.from(new Uint16Array(fSlice.buffer))
        : new Uint32Array(fSlice.buffer);
    res = { vertices, faces };
  } else if (Array.isArray(o?.vertices) && Array.isArray(o?.faces)) {
    res = {
      vertices: new Float32Array(o.vertices),
      faces: Uint32Array.from(o.faces),
    };
  } else {
    throw Error("Missing solid mesh data");
  }
  meshCache.set(o, res);
  return res;
}
export const beds = {
  "Prusa MK4S": [250, 210, 220, "FDM"],
  "Bambu Lab X1C": [256, 256, 256, "FDM"],
  "Voron 2.4 300": [300, 300, 300, "FDM"],
  "Ender-3 V3 SE": [220, 220, 250, "FDM"],
  "Kobra S1": [250, 250, 250, "FDM"],
  "Mars 5 Ultra": [153, 77, 165, "Resin"],
  "Saturn 4 Ultra 16K": [211, 118, 220, "Resin"],
};
export const shapes = [
  "Vase",
  "Box",
  "Cylinder",
  "Sphere",
  "Cone",
  "Ring",
  "Plate",
  "Bushing",
  "Flange",
  "Gear",
  "HexNut",
  "Bolt",
  "Bracket",
];
export function part(kind) {
  return {
    kind,
    x: 0,
    y: 0,
    z: 0,
    w: kind === "Vase" ? 84 : 36,
    d: kind === "Vase" ? 84 : 36,
    h: kind === "Vase" ? 112 : kind === "Ring" ? 10 : 36,
    ...(kind === "Flange"
      ? { w: 60, d: 60, h: 6, bore: 12, pcd: 30, bolt: 4, holes: 6 }
      : kind === "Plate"
        ? { w: 70, d: 45, h: 5, bore: 4, inset: 7, radius: 4 }
        : kind === "Bushing"
          ? { bore: 14, h: 20 }
          : kind === "Gear"
            ? { w: 50, d: 50, h: 8, bore: 8, teeth: 16, pressureAngle: 20, helix: 0 }
            : kind === "HexNut"
              ? { w: 24, d: 20.8, h: 10, bore: 10, pitch: 0, clearance: 0.25 }
              : kind === "Bolt"
                ? { w: 18, d: 15.6, h: 30, shaft: 10, pitch: 1.5, headH: 6 }
                : kind === "Bracket"
                  ? { w: 50, d: 40, h: 40, wall: 6 }
                  : {}),
    angle: 0,
    twist: 75,
    color: "#47cdb6",
  };
}
function validPart(o, depth = 0) {
  if (!o || depth > 8) return false;
  if (typeof o.color !== "string" || !/^#[0-9a-f]{6}$/i.test(o.color))
    return false;
  if (!(shapes.includes(o.kind) || validSolid(o, depth))) return false;
  if (!fits(o)) return false;
  if (
    !["w", "d", "h", "x", "y", "z", "angle", "twist"].every(
      (k) =>
        Number.isFinite(o[k]) &&
        Math.abs(o[k]) <= 1000 &&
        (!["w", "d", "h"].includes(k) || o[k] >= 1),
    )
  )
    return false;
  if (
    !["rx", "ry"].every(
      (k) =>
        o[k] === undefined || (Number.isFinite(o[k]) && Math.abs(o[k]) <= 1000),
    )
  )
    return false;
  if (
    o.name !== undefined &&
    (typeof o.name !== "string" || o.name.length > 80)
  )
    return false;
  if (
    o.extruder !== undefined &&
    (!Number.isInteger(o.extruder) || o.extruder < 1 || o.extruder > 4)
  )
    return false;
  if (o.cadRecipe !== undefined) {
    if (
      !o.cadRecipe ||
      typeof o.cadRecipe !== "object" ||
      typeof o.cadRecipe.type !== "string"
    )
      return false;
    try {
      if (JSON.stringify(o.cadRecipe).length > 50000) return false;
    } catch {
      return false;
    }
  }
  return true;
}
export function valid(p) {
  if (p?.version !== 1 || typeof p.bed !== "string" || !Array.isArray(p.parts))
    return false;
  const knownBed =
    Object.hasOwn(beds, p.bed) ||
    (p.customBed &&
      p.customBed.name === p.bed &&
      Array.isArray(p.customBed.size) &&
      p.customBed.size.length === 4 &&
      [0, 1, 2].every(
        (i) =>
          Number.isFinite(p.customBed.size[i]) &&
          p.customBed.size[i] >= 50 &&
          p.customBed.size[i] <= 1000,
      ) &&
      ["FDM", "Resin"].includes(p.customBed.size[3]));
  if (!knownBed || p.parts.length > 50) return false;
  if (
    p.shrinkage !== undefined &&
    (!Number.isFinite(p.shrinkage) || p.shrinkage < 0 || p.shrinkage > 3)
  )
    return false;
  if (p.ams !== undefined) {
    const validMats = ["PLA", "PETG", "ABS", "TPU"];
    if (
      !Array.isArray(p.ams) ||
      p.ams.length < 1 ||
      p.ams.length > 4 ||
      !p.ams.every(
        (s) =>
          s &&
          typeof s.color === "string" &&
          /^#[0-9a-f]{6}$/i.test(s.color) &&
          validMats.includes(s.material),
      )
    )
      return false;
  }
  if (p.colorSwaps !== undefined) {
    if (
      !Array.isArray(p.colorSwaps) ||
      p.colorSwaps.length > 20 ||
      !p.colorSwaps.every(
        (sw) =>
          sw &&
          Number.isFinite(sw.zMm) &&
          sw.zMm > 0 &&
          sw.zMm <= 1000 &&
          Number.isInteger(sw.slot) &&
          sw.slot >= 1 &&
          sw.slot <= 4,
      )
    )
      return false;
  }
  if (!p.parts.every((o) => validPart(o, 0))) return false;
  if (p.plates !== undefined) {
    if (
      !Array.isArray(p.plates) ||
      p.plates.length === 0 ||
      p.plates.length > 10 ||
      !p.plates.every(
        (pl) =>
          Array.isArray(pl) &&
          pl.length <= 50 &&
          pl.every((o) => validPart(o, 0)),
      )
    )
      return false;
  }
  return true;
}
function vase(twist) {
  const vertices = [],
    indices = [],
    n = 160,
    m = 48;
  function loop(r, z, t, flute) {
    const start = vertices.length / 3;
    for (let i = 0; i < n; i++) {
      const a = (i * 2 * Math.PI) / n,
        R = r + flute * Math.cos(16 * (a - (t * twist * Math.PI) / 180));
      vertices.push(R * Math.cos(a), R * Math.sin(a), z);
      if (start) {
        const j = start + i,
          k = start + ((i + 1) % n);
        indices.push(j - n, k - n, k, j - n, k, j);
      }
    }
  }
  function row(i, inside) {
    const t = i / m;
    loop(
      0.36 +
        0.103 * Math.sin(2 * Math.PI * t) +
        0.05 * t -
        (inside ? 0.034 : 0),
      t,
      t,
      0.025,
    );
  }
  for (let i = 0; i <= m; i++) row(i, false);
  for (let i = m; i >= 1; i--) row(i, true);
  const end = vertices.length / 3;
  vertices.push(0, 0, 0, 0, 0, 1 / m);
  for (let i = 0; i < n; i++) {
    const k = (i + 1) % n;
    indices.push(end, k, i, end + 1, end - n + i, end - n + k);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(vertices, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}
export function mesh(o) {
  const g = {
    Solid: () => {
      const { vertices, faces } = unpackMesh(o);
      const g = new BufferGeometry();
      g.setAttribute("position", new Float32BufferAttribute(vertices, 3));
      g.setIndex(new BufferAttribute(faces, 1));
      const flat = g.toNonIndexed();
      flat.computeVertexNormals();
      return flat;
    },
    Flange: () => extrude(o),
    Plate: () => extrude(o),
    Bushing: () => extrude(o),
    Gear: () => extrude(o),
    HexNut: () => ((o.pitch || 0) > 0 ? buildThreadedHexNut(o) : extrude(o)),
    Bolt: () => buildBolt(o),
    Bracket: () => extrude(o),
    Box: () => new BoxGeometry(),
    Cylinder: () =>
      new CylinderGeometry(0.5, 0.5, 1, 80).rotateX(Math.PI / 2),
    Sphere: () => new SphereGeometry(0.5, 64, 32),
    Cone: () => new ConeGeometry(0.5, 1, 80).rotateX(Math.PI / 2),
    Ring: () => new TorusGeometry(0.36, 0.14, 32, 80),
    Vase: () => vase(o.twist),
  }[o.kind]();
  if (o.kind === "Gear" && Math.abs(o.w - o.d) < 1e-6) {
    g.computeBoundingBox();
    const bb = g.boundingBox;
    g.translate(0, 0, -(bb.min.z + bb.max.z) * 0.5);
    g.scale(1, 1, o.h / (bb.max.z - bb.min.z));
  } else {
    g.center();
    const s = g.boundingBox.getSize(new Vector3());
    g.scale(o.w / s.x, o.d / s.y, o.h / s.z);
  }
  const obj = new Mesh(
    g,
    new MeshStandardMaterial({ color: o.color, roughness: 0.48 }),
  );
  obj.rotation.set(
    ((o.rx || 0) * Math.PI) / 180,
    ((o.ry || 0) * Math.PI) / 180,
    (o.angle * Math.PI) / 180,
    "XYZ",
  );
  obj.position.set(o.x, o.y, 0);
  obj.updateMatrixWorld();
  const box = new Box3().setFromObject(obj, true);
  obj.position.z = o.z - box.min.z;
  obj.updateMatrixWorld();
  return obj;
}
export function check(objects, [w, d, h]) {
  const boxes = objects.map((o) => new Box3().setFromObject(o, true));
  if (!boxes.length) return "Empty plate";
  if (
    boxes.some(
      ({ min: a, max: b }) =>
        a.x < -w / 2 - 0.001 ||
        b.x > w / 2 + 0.001 ||
        a.y < -d / 2 - 0.001 ||
        b.y > d / 2 + 0.001 ||
        a.z < -0.001 ||
        b.z > h + 0.001,
    )
  )
    return "Outside build volume";
  if (boxes.some((a, i) => boxes.slice(i + 1).some((b) => a.intersectsBox(b))))
    return "Check possible overlap";
  if (boxes.some((b) => b.min.z > 0.001)) return "Floating part";
  return "Within build volume";
}

function fits(o) {
  const min = Math.min(o.w, o.d);
  const bev = o.bevel ?? 0;
  const tol = o.holeTol ?? 0;
  if (!Number.isFinite(bev) || bev < 0 || bev > 5) return false;
  if (!Number.isFinite(tol) || tol < 0 || tol > 0.8) return false;
  if (
    ["Plate", "Bushing", "Flange", "Gear", "HexNut"].includes(o.kind) &&
    bev > o.h * 0.35
  )
    return false;
  if (o.kind === "Bracket") {
    if (!Number.isFinite(o.wall) || o.wall < 1 || o.wall >= Math.min(o.w, o.h) * 0.8)
      return false;
    return bev <= Math.min(o.wall, o.d) * 0.35;
  }
  const effBore = (o.bore || 0) + tol;
  if (o.kind === "Gear") {
    if (!Number.isInteger(o.teeth) || o.teeth < 6 || o.teeth > 48) return false;
    if (!Number.isFinite(o.bore) || o.bore < 0.2 || effBore >= min * 0.68)
      return false;
    const pa = o.pressureAngle ?? 20;
    if (!Number.isFinite(pa) || pa < 14.5 || pa > 25) return false;
    const hx = o.helix ?? 0;
    if (!Number.isFinite(hx) || Math.abs(hx) > 45) return false;
    return bev <= (min * 0.72 - effBore) * 0.2;
  }
  if (o.kind === "HexNut") {
    if (!Number.isFinite(o.bore) || o.bore < 0.2 || effBore >= min * 0.8)
      return false;
    const pitch = o.pitch ?? 0;
    const clr = o.clearance ?? 0.25;
    if (!Number.isFinite(pitch) || (pitch !== 0 && (pitch < 0.5 || pitch > 6)))
      return false;
    if (!Number.isFinite(clr) || clr < 0 || clr > 1) return false;
    if (pitch > 0) {
      if (pitch > o.h * 0.5) return false;
      if (effBore + 2 * clr + 0.4 >= min * 0.86) return false;
    }
    return bev <= (min * 0.86 - effBore) * 0.25;
  }
  if (o.kind === "Bolt") {
    const maxShaft = o.headH > 0 ? min * 0.92 : min;
    if (!Number.isFinite(o.shaft) || o.shaft < 2 || o.shaft > maxShaft)
      return false;
    if (
      !Number.isFinite(o.pitch) ||
      o.pitch < 0.5 ||
      o.pitch > Math.min(6, o.shaft * 0.5)
    )
      return false;
    if (
      !Number.isFinite(o.headH) ||
      o.headH < 0 ||
      o.headH > o.h - Math.max(2, o.pitch * 2)
    )
      return false;
    return true;
  }
  if (o.kind === "Flange") {
    const effBolt = o.bolt + tol;
    return (
      [o.bore, o.bolt, o.pcd].every((v) => Number.isFinite(v) && v >= 0.2) &&
      Number.isInteger(o.holes) &&
      o.holes >= 2 &&
      o.holes <= 24 &&
      o.pcd + effBolt < min &&
      o.pcd > effBore + effBolt &&
      o.pcd * Math.sin(Math.PI / o.holes) > effBolt
    );
  }
  if (o.kind !== "Plate" && o.kind !== "Bushing") return true;
  if (!Number.isFinite(o.bore) || o.bore < 0.2 || effBore >= min) return false;
  return (
    o.kind === "Bushing" ||
    (Number.isFinite(o.radius) &&
      Number.isFinite(o.inset) &&
      o.radius >= 0 &&
      o.radius <= o.inset &&
      o.inset > effBore / 2 &&
      2 * o.inset + effBore < min)
  );
}

// ISO 68-1 60-degree trapezoidal thread profile radial interpolation (phase in [0, 1)).
function isoProfileRadius(phase, rMin, rMaj) {
  const p = ((phase % 1) + 1) % 1;
  if (p < 0.125) return rMaj; // crest flat
  if (p < 0.4375) return rMaj - ((p - 0.125) / 0.3125) * (rMaj - rMin); // falling flank
  if (p < 0.6875) return rMin; // root flat
  return rMin + ((p - 0.6875) / 0.3125) * (rMaj - rMin); // rising flank
}

// 48-point CCW hex perimeter (8 subdivisions/edge) scaled to exact W x D bounding box.
function hexPerimeter48(w, d) {
  const pts = [];
  const yScale = d / (2 * Math.sin(Math.PI / 3));
  const xScale = w / 2;
  const corners = [];
  for (let i = 0; i < 6; i++) {
    const th = (i * Math.PI) / 3;
    corners.push([xScale * Math.cos(th), yScale * Math.sin(th)]);
  }
  const segs = 8;
  for (let i = 0; i < 6; i++) {
    const [x0, y0] = corners[i];
    const [x1, y1] = corners[(i + 1) % 6];
    for (let s = 0; s < segs; s++) {
      const t = s / segs;
      pts.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]);
    }
  }
  return pts;
}

function buildBolt(o) {
  const N = 48;
  const pitch = o.pitch || 1.5;
  const headH = o.headH || 0;
  const h = o.h;
  const threadLen = h - headH;
  const nz = Math.max(8, Math.min(240, Math.ceil((threadLen / pitch) * 8)));
  const fade = Math.min(threadLen * 0.2, pitch * 0.4);
  const verts = [];
  const faces = [];
  const pushV = (x, y, z) => {
    verts.push(x, y, z);
    return verts.length / 3 - 1;
  };
  const tri = (a, b, c) => faces.push(a, b, c);
  const addRing = (pts, z) => pts.map(([x, y]) => pushV(x, y, z));
  const stitchOuter = (rA, rB) => {
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      tri(rA[i], rA[j], rB[j]);
      tri(rA[i], rB[j], rB[i]);
    }
  };

  if (headH > 0) {
    const hex = hexPerimeter48(o.w, o.d);
    const cBot = pushV(0, 0, 0);
    const rHexBot = addRing(hex, 0);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      tri(cBot, rHexBot[j], rHexBot[i]);
    }
    const rHexTop = addRing(hex, headH);
    stitchOuter(rHexBot, rHexTop);

    const rMaj = o.shaft * 0.5;
    const rMin = Math.max(0.4, rMaj - 0.6134 * pitch);
    let prevRing = rHexTop;
    for (let k = 0; k <= nz; k++) {
      const dz = (k / nz) * threadLen;
      const z = headH + dz;
      const fadeBot = fade > 0 ? Math.min(1, dz / fade) : 1;
      const fadeTop = fade > 0 ? Math.min(1, (threadLen - dz) / fade) : 1;
      const amp = Math.min(fadeBot, fadeTop);
      const rEffMin = rMaj - (rMaj - rMin) * amp;
      const ring = [];
      for (let i = 0; i < N; i++) {
        const theta = (i * 2 * Math.PI) / N;
        const r = isoProfileRadius(dz / pitch - theta / (2 * Math.PI), rEffMin, rMaj);
        ring.push(pushV(r * Math.cos(theta), r * Math.sin(theta), z));
      }
      stitchOuter(prevRing, ring);
      prevRing = ring;
    }
    const cTop = pushV(0, 0, h);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      tri(cTop, prevRing[i], prevRing[j]);
    }
  } else {
    // Headless threaded rod/stud occupying full w x d x h bounds
    const rMajX = o.w * 0.5;
    const rMajY = o.d * 0.5;
    const rMajRef = Math.min(rMajX, rMajY);
    const rMinScale = Math.max(0.4, rMajRef - 0.6134 * pitch) / rMajRef;
    const cBot = pushV(0, 0, 0);
    let prevRing = null;
    for (let k = 0; k <= nz; k++) {
      const dz = (k / nz) * h;
      const fadeBot = fade > 0 ? Math.min(1, dz / fade) : 1;
      const fadeTop = fade > 0 ? Math.min(1, (h - dz) / fade) : 1;
      const amp = Math.min(fadeBot, fadeTop);
      const sMin = 1 - (1 - rMinScale) * amp;
      const ring = [];
      for (let i = 0; i < N; i++) {
        const theta = (i * 2 * Math.PI) / N;
        const kRad = isoProfileRadius(dz / pitch - theta / (2 * Math.PI), sMin, 1);
        ring.push(
          pushV(rMajX * kRad * Math.cos(theta), rMajY * kRad * Math.sin(theta), dz),
        );
      }
      if (prevRing === null) {
        for (let i = 0; i < N; i++) {
          const j = (i + 1) % N;
          tri(cBot, ring[j], ring[i]);
        }
      } else {
        stitchOuter(prevRing, ring);
      }
      prevRing = ring;
    }
    const cTop = pushV(0, 0, h);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      tri(cTop, prevRing[i], prevRing[j]);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(verts, 3));
  g.setIndex(faces);
  g.computeVertexNormals();
  return g;
}

function buildThreadedHexNut(o) {
  const N = 48;
  const pitch = o.pitch || 1.5;
  const clr = o.clearance ?? 0.25;
  const h = o.h;
  const nz = Math.max(8, Math.min(200, Math.ceil((h / pitch) * 8)));
  const fade = Math.min(h * 0.2, pitch * 0.4);
  const tol = o.holeTol || 0;
  const rMaj = (o.bore + tol) * 0.5 + clr;
  const rMin = Math.max(0.3, rMaj - 0.6134 * pitch);
  const hex = hexPerimeter48(o.w, o.d);

  const verts = [];
  const faces = [];
  const pushV = (x, y, z) => {
    verts.push(x, y, z);
    return verts.length / 3 - 1;
  };
  const tri = (a, b, c) => faces.push(a, b, c);
  const addRing = (pts, z) => pts.map(([x, y]) => pushV(x, y, z));

  const rOutBot = addRing(hex, 0);
  const rOutTop = addRing(hex, h);
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    tri(rOutBot[i], rOutBot[j], rOutTop[j]);
    tri(rOutBot[i], rOutTop[j], rOutTop[i]);
  }

  let rInBot = null;
  let prevIn = null;
  for (let k = 0; k <= nz; k++) {
    const dz = (k / nz) * h;
    const fadeBot = fade > 0 ? Math.min(1, dz / fade) : 1;
    const fadeTop = fade > 0 ? Math.min(1, (h - dz) / fade) : 1;
    const amp = Math.min(fadeBot, fadeTop);
    // Open slightly to rMaj at ends for clean chamfered thread lead-in.
    const rEffMin = rMaj - (rMaj - rMin) * amp;
    const ring = [];
    for (let i = 0; i < N; i++) {
      const theta = (i * 2 * Math.PI) / N;
      const r = isoProfileRadius(dz / pitch - theta / (2 * Math.PI), rEffMin, rMaj);
      ring.push(pushV(r * Math.cos(theta), r * Math.sin(theta), dz));
    }
    if (prevIn === null) {
      rInBot = ring;
    } else {
      // Inward-facing internal thread wall
      for (let i = 0; i < N; i++) {
        const j = (i + 1) % N;
        tri(prevIn[i], ring[j], prevIn[j]);
        tri(prevIn[i], ring[i], ring[j]);
      }
    }
    prevIn = ring;
  }
  const rInTop = prevIn;
  // Bottom annular cap (-Z normal)
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    tri(rOutBot[i], rInBot[j], rOutBot[j]);
    tri(rOutBot[i], rInBot[i], rInBot[j]);
  }
  // Top annular cap (+Z normal)
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    tri(rOutTop[i], rOutTop[j], rInTop[j]);
    tri(rOutTop[i], rInTop[j], rInTop[i]);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(verts, 3));
  g.setIndex(faces);
  g.computeVertexNormals();
  return g;
}

function extrude(o) {
  const shape = new Shape(),
    a = o.w / 2,
    b = o.d / 2,
    r = o.radius;
  const bev = o.bevel || 0;
  const tol = o.holeTol || 0;
  const circum = 1 / Math.cos(Math.PI / 64);
  function drill(x, y, diameter = o.bore) {
    const path = new Path();
    path.absarc(x, y, ((diameter + tol) * circum) / 2, 0, Math.PI * 2, true);
    shape.holes.push(path);
  }
  if (o.kind === "Bracket") {
    const w = o.w,
      h = o.h,
      t = o.wall;
    shape.moveTo(0, 0);
    shape.lineTo(w, 0);
    shape.lineTo(w, t);
    shape.lineTo(t, t);
    shape.lineTo(t, h);
    shape.lineTo(0, h);
    shape.closePath();
    const g = new ExtrudeGeometry(shape, {
      depth: Math.max(0.2, o.d - 2 * bev),
      curveSegments: 16,
      bevelEnabled: bev > 0,
      bevelThickness: bev,
      bevelSize: bev,
      bevelSegments: 2,
    });
    // Rotate so L-profile lies in XZ plane and upright rises along +Z.
    g.rotateX(Math.PI / 2);
    return g;
  }
  if (o.kind === "Gear") {
    // True involute spur/helical gear tooth geometry.
    const n = o.teeth;
    const paRad = ((o.pressureAngle ?? 20) * Math.PI) / 180;
    const inv = (phi) => Math.tan(phi) - phi;
    const rAdd = 1.0;
    const rPitch = n / (n + 2);
    const rBase = rPitch * Math.cos(paRad);
    const minDim = Math.min(o.w, o.d);
    const rRoot = Math.max((o.bore + tol) / minDim + 0.08, (n - 2.5) / (n + 2));
    const halfToothBase = (Math.PI / (2 * n)) * 0.97 + inv(paRad);
    const rStart = Math.max(rRoot, rBase);
    const step = (Math.PI * 2) / n;
    const flankSteps = 5;
    let firstPt = true;
    const emit = (rad, th) => {
      const px = rad * a * Math.cos(th);
      const py = rad * b * Math.sin(th);
      if (firstPt) {
        shape.moveTo(px, py);
        firstPt = false;
      } else {
        shape.lineTo(px, py);
      }
    };
    for (let i = 0; i < n; i++) {
      const ang = i * step;
      // Leading root point
      emit(rRoot, ang - step * 0.5 + 0.002);
      if (rRoot < rStart) emit(rRoot, ang - halfToothBase);
      // Rising involute flank (root -> addendum)
      for (let s = 0; s <= flankSteps; s++) {
        const rad = rStart + (rAdd - rStart) * (s / flankSteps);
        const phi = Math.acos(Math.min(1, rBase / rad));
        emit(rad, ang - (halfToothBase - inv(phi)));
      }
      // Falling involute flank (addendum -> root)
      for (let s = flankSteps; s >= 0; s--) {
        const rad = rStart + (rAdd - rStart) * (s / flankSteps);
        const phi = Math.acos(Math.min(1, rBase / rad));
        emit(rad, ang + (halfToothBase - inv(phi)));
      }
      if (rRoot < rStart) emit(rRoot, ang + halfToothBase);
    }
    shape.closePath();
    drill(0, 0);
  } else if (o.kind === "HexNut") {
    // Scale outer hex Y to exact [-b, +b] so mesh() applies (1,1,1) XY scale and bore stays 100% circular.
    const yScale = b / Math.sin(Math.PI / 3);
    for (let i = 0; i < 6; i++) {
      const th = (i * Math.PI) / 3;
      const px = a * Math.cos(th);
      const py = yScale * Math.sin(th);
      if (i === 0) shape.moveTo(px, py);
      else shape.lineTo(px, py);
    }
    shape.closePath();
    drill(0, 0);
  } else if (o.kind === "Bushing" || o.kind === "Flange") {
    shape.absellipse(0, 0, a, b, 0, Math.PI * 2, false, 0);
    drill(0, 0);
    if (o.kind === "Flange")
      for (let i = 0; i < o.holes; i++) {
        const angle = (2 * Math.PI * i) / o.holes;
        drill(
          (o.pcd / 2) * Math.cos(angle),
          (o.pcd / 2) * Math.sin(angle),
          o.bolt,
        );
      }
  } else {
    shape.moveTo(-a + r, -b);
    shape.lineTo(a - r, -b);
    if (r) shape.absarc(a - r, -b + r, r, -Math.PI / 2, 0, false);
    shape.lineTo(a, b - r);
    if (r) shape.absarc(a - r, b - r, r, 0, Math.PI / 2, false);
    shape.lineTo(-a + r, b);
    if (r) shape.absarc(-a + r, b - r, r, Math.PI / 2, Math.PI, false);
    shape.lineTo(-a, -b + r);
    if (r) shape.absarc(-a + r, -b + r, r, Math.PI, 1.5 * Math.PI, false);
    for (const i of [-1, 1])
      for (const j of [-1, 1]) drill(i * (a - o.inset), j * (b - o.inset));
  }
  const helix = o.kind === "Gear" ? o.helix || 0 : 0;
  const depth = Math.max(0.2, o.h - 2 * bev);
  const g = new ExtrudeGeometry(shape, {
    depth,
    steps: Math.abs(helix) > 0.01 ? 16 : 1,
    curveSegments: 64,
    bevelEnabled: bev > 0,
    bevelThickness: bev,
    bevelSize: bev,
    bevelSegments: 2,
  });
  if (Math.abs(helix) > 0.01) {
    const pos = g.attributes.position;
    const totalRad = (helix * Math.PI) / 180;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      const t = Math.max(0, Math.min(1, z / depth));
      const ang = t * totalRad;
      const c = Math.cos(ang),
        s = Math.sin(ang);
      const x = pos.getX(i),
        y = pos.getY(i);
      pos.setXY(i, x * c - y * s, x * s + y * c);
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
  }
  return g;
}
function validSolid(o, depth = 0) {
  if (o.kind !== "Solid") return false;
  if (typeof o.mesh64 === "string") {
    if (o.mesh64.length === 0 || o.mesh64.length > 8000000) return false;
  } else if (!Array.isArray(o.vertices) || !Array.isArray(o.faces)) {
    return false;
  }
  if (o.recipe !== undefined) {
    const r = o.recipe;
    if (
      !r ||
      !["add", "subtract", "intersect"].includes(r.op) ||
      !validPart(r.left, depth + 1) ||
      !validPart(r.right, depth + 1)
    )
      return false;
  }
  let v, f;
  try {
    ({ vertices: v, faces: f } = unpackMesh(o));
  } catch {
    return false;
  }
  if (
    v.length < 12 ||
    f.length < 12 ||
    v.length % 3 ||
    f.length % 3 ||
    v.length > 300000 ||
    f.length > 600000
  )
    return false;
  const vertCount = v.length / 3;
  for (let i = 0; i < v.length; i++)
    if (!Number.isFinite(v[i]) || Math.abs(v[i]) > 3000) return false;
  for (let i = 0; i < f.length; i++)
    if (!Number.isInteger(f[i]) || f[i] < 0 || f[i] >= vertCount) return false;
  const size = new Box3().setFromArray(v).getSize(new Vector3());
  return Math.min(size.x, size.y, size.z) > 0.0001;
}
const analysisCache = new WeakMap();
function analysisSig(o) {
  return [
    o.kind, o.w, o.d, o.h, o.x, o.y, o.z, o.rx || 0, o.ry || 0, o.angle,
    o.twist, o.bore, o.inset, o.radius, o.pcd, o.bolt, o.holes, o.teeth,
    o.pressureAngle || 20, o.helix || 0, o.pitch || 0, o.shaft || 0,
    o.headH ?? 0, o.clearance ?? 0.25, o.holeTol || 0,
    o.wall, o.bevel || 0, o.mesh64?.length || 0,
  ].join("|");
}
export function analyzePart(o) {
  const sig = analysisSig(o);
  const cached = analysisCache.get(o);
  if (cached && cached.sig === sig) return cached.val;
  const m = mesh(o);
  m.updateMatrixWorld();
  const g = m.geometry;
  const pos = g.attributes.position;
  const idx = g.index;
  const triCount = Math.round((idx ? idx.count : pos.count) / 3);
  const v0 = new Vector3(),
    v1 = new Vector3(),
    v2 = new Vector3();
  const e1 = new Vector3(),
    e2 = new Vector3(),
    n = new Vector3();
  const edges = new Map();
  const vid = (p) =>
    Math.round(p.x * 1000) +
    "," +
    Math.round(p.y * 1000) +
    "," +
    Math.round(p.z * 1000);
  let vol = 0,
    totalArea = 0,
    overhangArea = 0,
    bedContactMm2 = 0,
    maxOverhangDeg = 0;
  let minZ = Infinity;
  for (let i = 0; i < triCount; i++) {
    const a = idx ? idx.getX(i * 3) : i * 3;
    const b = idx ? idx.getX(i * 3 + 1) : i * 3 + 1;
    const c = idx ? idx.getX(i * 3 + 2) : i * 3 + 2;
    v0.fromBufferAttribute(pos, a).applyMatrix4(m.matrixWorld);
    v1.fromBufferAttribute(pos, b).applyMatrix4(m.matrixWorld);
    v2.fromBufferAttribute(pos, c).applyMatrix4(m.matrixWorld);
    minZ = Math.min(minZ, v0.z, v1.z, v2.z);
    vol +=
      (v0.x * (v1.y * v2.z - v1.z * v2.y) +
        v0.y * (v1.z * v2.x - v1.x * v2.z) +
        v0.z * (v1.x * v2.y - v1.y * v2.x)) /
      6;
    e1.subVectors(v1, v0);
    e2.subVectors(v2, v0);
    n.crossVectors(e1, e2);
    const len = n.length();
    if (len > 1e-10) {
      const area = len * 0.5;
      totalArea += area;
      const nz = n.z / len;
      if (v0.z <= o.z + 0.05 && v1.z <= o.z + 0.05 && v2.z <= o.z + 0.05 && nz < -0.9) {
        bedContactMm2 += area;
      } else if (nz < -0.05 && (v0.z + v1.z + v2.z) / 3 > o.z + 0.25) {
        // Angle from vertical: 0° = vertical wall, 90° = horizontal overhang facing down.
        const overhangDeg = (Math.asin(Math.min(1, -nz)) * 180) / Math.PI;
        if (overhangDeg > maxOverhangDeg) maxOverhangDeg = overhangDeg;
        if (overhangDeg > 45) overhangArea += area;
      }
    }
    const ids = [vid(v0), vid(v1), vid(v2)];
    for (let j = 0; j < 3; j++) {
      const ia = ids[j],
        ib = ids[(j + 1) % 3];
      if (ia === ib) continue;
      const key = ia < ib ? ia + "|" + ib : ib + "|" + ia;
      const cur = edges.get(key) || { sum: 0, count: 0 };
      cur.sum += ia < ib ? 1 : -1;
      cur.count += 1;
      edges.set(key, cur);
    }
  }
  let openEdges = 0,
    nonManifoldEdges = 0;
  for (const e of edges.values()) {
    if (e.count > 2) nonManifoldEdges++;
    else if (e.sum !== 0) openEdges++;
  }
  g.dispose();
  m.material.dispose();
  const val = {
    triangles: triCount,
    volumeCm3: Math.abs(vol) / 1000,
    watertight: openEdges === 0 && nonManifoldEdges === 0,
    openEdges,
    nonManifoldEdges,
    bedContactMm2: Math.round(bedContactMm2 * 10) / 10,
    overhangPct:
      totalArea > 0 ? Math.round((overhangArea / totalArea) * 1000) / 10 : 0,
    maxOverhangDeg: Math.round(maxOverhangDeg),
  };
  analysisCache.set(o, { sig, val });
  return val;
}
export function meshStats(o) {
  const { triangles, volumeCm3 } = analyzePart(o);
  return { triangles, volumeCm3 };
}
export function bestOrientation(o) {
  const candidates = [
    [0, 0],
    [90, 0],
    [-90, 0],
    [180, 0],
    [0, 90],
    [0, -90],
  ];
  let best = null;
  let bestScore = Infinity;
  for (const [rx, ry] of candidates) {
    const a = analyzePart({ ...o, rx, ry, x: 0, y: 0, z: 0 });
    const score = a.overhangPct * 100 - Math.min(30, a.bedContactMm2 / 40);
    if (score < bestScore) {
      bestScore = score;
      best = {
        rx,
        ry,
        overhangPct: a.overhangPct,
        bedContactMm2: a.bedContactMm2,
      };
    }
  }
  return best;
}
