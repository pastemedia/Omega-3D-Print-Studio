import init from "manifold-3d";
import wasmBinary from "manifold-3d/manifold.wasm";
import {
  combine,
  recombine,
  hollow,
  repairMesh,
  mirrorSolid,
  splitSolid,
  createTextSolid,
} from "./boolean.mjs";
let kernel;
init({ wasmBinary })
  .then((m) => {
    m.setup();
    kernel = m;
  })
  .catch(console.error);
import {
  Box3,
  BoxGeometry,
  BoxHelper,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  Euler,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  Line,
  LineBasicMaterial,
  LineSegments,
  Matrix3,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  RingGeometry,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import type { Intersection, Material } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import {
  beds,
  shapes,
  part,
  valid,
  mesh,
  check,
  analyzePart,
  bestOrientation,
  unpackMesh,
} from "./model.mjs";
import { materials } from "./process.mjs";
import { importMesh, export3MF, exportSTEP } from "./io.mjs";
import { parseTTF } from "./fonts.mjs";
import { createReliefSolid } from "./relief.mjs";
import {
  SKETCH_PRESETS,
  expandFilletedProfile,
  solveSketchConstraints,
  createSketchSolid,
  createLoftSolid,
  createPipeSolid,
  createCylindricalWrapSolid,
  mateParts,
  createCalibrationParts,
} from "./cad.mjs";
import {
  subdivideSolid,
  smoothSolid,
  bevelEdgesSolid,
  createSculptBase,
  remeshForSculpt,
  applySculptBrush,
  buildVertexNeighbors,
  packSculptedGeometry,
} from "./sculpt.mjs";

const $ = (id: string) => document.getElementById(id) as any;
const builtInBeds = new Set(Object.keys(beds));
const CUSTOM_BEDS_KEY = "omega3d-custom-beds";
const SLICE_PREFS_KEY = "omega3d-slice-prefs";
const RECOVERY_KEY = "omega3d-draft";
const IDB_NAME = "omega3d-db";
const IDB_STORE = "drafts";

function loadCustomBeds() {
  try {
    const raw = JSON.parse(localStorage.getItem(CUSTOM_BEDS_KEY) || "{}");
    if (raw && typeof raw === "object") {
      for (const [name, size] of Object.entries(raw)) {
        if (
          typeof name === "string" &&
          !builtInBeds.has(name) &&
          Array.isArray(size) &&
          size.length === 4 &&
          [0, 1, 2].every(
            (i) => Number.isFinite(size[i]) && size[i] >= 50 && size[i] <= 1000,
          ) &&
          ["FDM", "Resin"].includes(size[3])
        ) {
          beds[name] = size;
        }
      }
    }
  } catch {}
}
function saveCustomBeds() {
  try {
    const custom: Record<string, any> = {};
    for (const [k, v] of Object.entries(beds)) {
      if (!builtInBeds.has(k)) custom[k] = v;
    }
    localStorage.setItem(CUSTOM_BEDS_KEY, JSON.stringify(custom));
  } catch {}
}
function rebuildPrinterSelect() {
  const sel = $("printer");
  if (!sel) return;
  const cur = sel.value;
  sel.replaceChildren();
  for (const name of Object.keys(beds)) sel.add(new Option(name, name));
  if (cur && Object.hasOwn(beds, cur)) sel.value = cur;
}
loadCustomBeds();

// Lightweight IndexedDB autosave helper for large mesh64 projects
function idbOpen(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(Error("No IndexedDB"));
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE))
        req.result.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbSet(val: { snap: string; ts: number }) {
  try {
    const db = await idbOpen();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(val, "latest");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {}
}
async function idbGet(): Promise<{ snap: string; ts: number } | null> {
  try {
    const db = await idbOpen();
    const res = await new Promise<any>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const r = tx.objectStore(IDB_STORE).get("latest");
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    });
    db.close();
    return res && typeof res.snap === "string" ? res : null;
  } catch {
    return null;
  }
}

const main = document.querySelector("main")!;
const renderer = new WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
main.append(renderer.domElement);
const scene = new Scene(),
  camera = new PerspectiveCamera(38, 1, 0.1, 10000);
camera.up.set(0, 0, 1);
const control = new OrbitControls(camera, renderer.domElement);
const plate = new Group(),
  objects = new Group(),
  overlay = new Group(),
  measureGroup = new Group();
const sun = new DirectionalLight(0xfff6e8, 2.4),
  rim = new DirectionalLight(0xc2ecff, 2);
sun.position.set(-120, -150, 240);
rim.position.set(60, 150, 70);
scene.add(
  plate,
  objects,
  overlay,
  measureGroup,
  sun,
  rim,
  new HemisphereLight(0xffffff, 0x9ab7db, 1.3),
);

const gizmo = new TransformControls(camera, renderer.domElement);
gizmo.setSpace("world");
const gizmoHelper = gizmo.getHelper();
scene.add(gizmoHelper);
type ViewportMode =
  | "select"
  | "translate"
  | "rotate"
  | "scale"
  | "layflat"
  | "measure"
  | "sculpt";
let gizmoMode: ViewportMode = "select";
let shiftHeld = false;
let measurePts: Vector3[] = [];
let lastBedKey = "";
let userEdited = false;

const DEFAULT_AMS = [
  { color: "#47cdb6", material: "PLA" },
  { color: "#f4b961", material: "PLA" },
  { color: "#e06c75", material: "PLA" },
  { color: "#61afef", material: "PLA" },
];
function getAmsSlots() {
  return Array.isArray(project.ams) && project.ams.length === 4
    ? project.ams
    : DEFAULT_AMS.map((s) => ({ ...s }));
}
function isDefaultAms(slots: any[]) {
  if (!Array.isArray(slots) || slots.length !== 4) return true;
  return slots.every(
    (s, i) =>
      s.color?.toLowerCase() === DEFAULT_AMS[i].color &&
      s.material === DEFAULT_AMS[i].material,
  );
}

function draw() {
  renderer.render(scene, camera);
}
control.addEventListener("change", draw);
gizmo.addEventListener("change", draw);
new ResizeObserver(() => {
  renderer.setSize(main.clientWidth, main.clientHeight);
  camera.aspect = main.clientWidth / main.clientHeight;
  camera.updateProjectionMatrix();
  draw();
}).observe(main);

let project: any = { version: 1, bed: "Prusa MK4S", parts: [part("Vase")] },
  plates: any[][] = [project.parts],
  activePlate = 0,
  projectName = "Plate",
  selected = 0;
let past: string[] = [],
  future: string[] = [];

function registerCustomBedFromProject(p: any) {
  if (
    p?.customBed &&
    typeof p.customBed.name === "string" &&
    Array.isArray(p.customBed.size) &&
    !builtInBeds.has(p.customBed.name)
  ) {
    beds[p.customBed.name] = p.customBed.size;
    saveCustomBeds();
    rebuildPrinterSelect();
  }
}

function syncProjectMeta() {
  plates[activePlate] = project.parts;
  if (plates.length > 1) project.plates = plates;
  else delete project.plates;
  if (!builtInBeds.has(project.bed) && beds[project.bed]) {
    project.customBed = { name: project.bed, size: beds[project.bed] };
  } else {
    delete project.customBed;
  }
  if (!(project.shrinkage > 0)) delete project.shrinkage;
  if (!project.ams || isDefaultAms(project.ams)) delete project.ams;
  if (!Array.isArray(project.colorSwaps) || !project.colorSwaps.length)
    delete project.colorSwaps;
  for (const p of project.parts) {
    if (p && p.extruder !== undefined && p.extruder <= 1) delete p.extruder;
  }
}
function loadProjectState(p: any) {
  registerCustomBedFromProject(p);
  project = p;
  if (Array.isArray(p.plates) && p.plates.length > 0) {
    plates = p.plates;
    activePlate = Math.min(activePlate, plates.length - 1);
    plates[activePlate] = p.parts;
  } else {
    plates = [p.parts];
    activePlate = 0;
  }
}
const snapshot = () => {
  syncProjectMeta();
  return JSON.stringify(project);
};

let initialLsSnap = "";
try {
  const raw = localStorage.getItem(RECOVERY_KEY);
  if (raw) {
    const saved = JSON.parse(raw);
    if (valid(saved)) {
      loadProjectState(saved);
      initialLsSnap = raw;
    }
  }
} catch {}

// Asynchronously check IndexedDB for a larger or newer recovery draft.
idbGet().then((rec) => {
  if (!rec || userEdited) return;
  if (rec.snap === initialLsSnap) return;
  try {
    const saved = JSON.parse(rec.snap);
    if (valid(saved) && (!initialLsSnap || rec.snap.length >= initialLsSnap.length)) {
      loadProjectState(saved);
      selected = 0;
      refresh();
      view();
    }
  } catch {}
});

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
function wrapDeg(d: number) {
  let a = (((d + 180) % 360) + 360) % 360 - 180;
  if (Math.abs(a) < 0.005) a = 0;
  return round2(a);
}

let dragBefore: string | null = null;
let dragChanged = false;
let dragStartDims: { w: number; d: number; h: number } | null = null;
let suppressClick = false;
gizmo.addEventListener("dragging-changed", (e: any) => {
  control.enabled = !e.value;
  if (e.value) suppressClick = true;
  else setTimeout(() => (suppressClick = false), 50);
});
gizmo.addEventListener("mouseDown", () => {
  dragBefore = snapshot();
  dragChanged = false;
  const o = project.parts[selected];
  dragStartDims = o ? { w: o.w, d: o.d, h: o.h } : null;
  if ($("fieldError")) $("fieldError").textContent = "";
});
gizmo.addEventListener("objectChange", () => {
  const obj = gizmo.object;
  const o = project.parts[selected];
  if (!obj || !o) return;
  if (gizmoMode === "translate") {
    const box = new Box3().setFromObject(obj, true);
    o.x = round2(Math.max(-1000, Math.min(1000, obj.position.x)));
    o.y = round2(Math.max(-1000, Math.min(1000, obj.position.y)));
    o.z = round2(Math.max(-1000, Math.min(1000, box.min.z)));
    dragChanged = true;
  } else if (gizmoMode === "rotate") {
    const box = new Box3().setFromObject(obj, true);
    const dz = o.z - box.min.z;
    if (Math.abs(dz) > 1e-4) obj.position.z += dz;
    o.rx = wrapDeg((obj.rotation.x * 180) / Math.PI);
    o.ry = wrapDeg((obj.rotation.y * 180) / Math.PI);
    o.angle = wrapDeg((obj.rotation.z * 180) / Math.PI);
    dragChanged = true;
  } else if (gizmoMode === "scale" && dragStartDims) {
    let sx = Math.abs(obj.scale.x);
    let sy = Math.abs(obj.scale.y);
    let sz = Math.abs(obj.scale.z);
    if (shiftHeld) {
      const s = [sx, sy, sz].sort(
        (a, b) => Math.abs(b - 1) - Math.abs(a - 1),
      )[0];
      sx = sy = sz = Math.max(0.01, s);
      obj.scale.set(sx, sy, sz);
    }
    const nw = round2(Math.max(1, Math.min(1000, dragStartDims.w * sx)));
    const nd = round2(Math.max(1, Math.min(1000, dragStartDims.d * sy)));
    const nh = round2(Math.max(1, Math.min(1000, dragStartDims.h * sz)));
    const test = structuredClone(project);
    Object.assign(test.parts[selected], { w: nw, d: nd, h: nh });
    if (valid(test)) {
      o.w = nw;
      o.d = nd;
      o.h = nh;
      dragChanged = true;
      if ($("fieldError")) $("fieldError").textContent = "";
    } else if ($("fieldError")) {
      $("fieldError").textContent =
        "Scale constrained by parametric geometry limits.";
    }
  }
  const status = check(objects.children, beds[project.bed]);
  $("status").textContent = "●　" + status;
  $("status").style.color =
    status === "Within build volume" ? "#65e2bf" : "#ffc573";
});
gizmo.addEventListener("mouseUp", () => {
  if (dragBefore && dragChanged && snapshot() !== dragBefore) {
    userEdited = true;
    past.push(dragBefore);
    while (past.length > 80 || past.reduce((n, x) => n + x.length, 0) > 48000000)
      past.shift();
    future = [];
  }
  dragBefore = null;
  dragStartDims = null;
  if (dragChanged) refresh();
});

function clearMeasure() {
  measurePts = [];
  clear(measureGroup);
  $("measurePill").hidden = true;
  $("measurePill").textContent = "";
}
function setGizmoMode(mode: ViewportMode) {
  if (gizmoMode === "measure" && mode !== "measure") clearMeasure();
  if (gizmoMode === "sculpt" && mode !== "sculpt") exitSculptMode();
  gizmoMode = mode;
  for (const [m, id] of [
    ["select", "modeSelect"],
    ["translate", "modeTranslate"],
    ["rotate", "modeRotate"],
    ["scale", "modeScale"],
    ["layflat", "modeLayFlat"],
    ["measure", "modeMeasure"],
    ["sculpt", "modeSculpt"],
  ] as const) {
    $(id).classList.toggle("active", m === mode);
  }
  renderer.domElement.style.cursor =
    mode === "layflat" || mode === "measure" || mode === "sculpt"
      ? "crosshair"
      : "";
  if (mode === "measure") {
    $("measurePill").hidden = false;
    $("measurePill").textContent = "Click first point on a part";
  }
  if (mode === "sculpt") enterSculptMode();
  syncGizmo();
  draw();
}
function syncGizmo() {
  const target = objects.children[selected];
  if (
    gizmoMode === "select" ||
    gizmoMode === "layflat" ||
    gizmoMode === "measure" ||
    gizmoMode === "sculpt" ||
    !target
  ) {
    gizmo.detach();
  } else {
    gizmo.setMode(gizmoMode);
    gizmo.attach(target);
  }
}
$("modeSelect").onclick = () => setGizmoMode("select");
$("modeTranslate").onclick = () => setGizmoMode("translate");
$("modeRotate").onclick = () => setGizmoMode("rotate");
$("modeScale").onclick = () => setGizmoMode("scale");
$("modeLayFlat").onclick = () => setGizmoMode("layflat");
$("modeMeasure").onclick = () => setGizmoMode("measure");
$("modeSculpt").onclick = () => setGizmoMode("sculpt");

function view(direction = [0.72, -1, 0.76], focus = false) {
  const [w, d, h] = beds[project.bed],
    o = project.parts[selected];
  const target = control.target;
  target.set(0, 0, Math.min(28, h * 0.14));
  let distance = Math.max(w, d) * 1.78;
  if (focus && o) {
    const [hx, hy] = halfExtent(o);
    target.set(o.x, o.y, o.z + o.h / 2);
    distance = Math.max(hx * 2, hy * 2, o.h) * 2.6;
  }
  camera.position
    .fromArray(direction)
    .normalize()
    .multiplyScalar(
      distance / Math.min(1, main.clientWidth / main.clientHeight / 1.15),
    )
    .add(target);
  control.update();
  draw();
}
$("home").onclick = () => view();
$("topView").onclick = () => view([0, -0.00001, 1]);
$("front").onclick = () => view([0, -1, 0]);
$("fit").onclick = () => view(undefined, true);

function edit(fn: () => void) {
  userEdited = true;
  const before = snapshot();
  past.push(before);
  while (past.length > 80 || past.reduce((n, x) => n + x.length, 0) > 48000000)
    past.shift();
  fn();
  syncProjectMeta();
  if (snapshot().length > 16000000) {
    const prev = JSON.parse(before);
    loadProjectState(prev);
    past.pop();
    refresh();
    alert("Project exceeds the 16 MB geometry limit.");
    return;
  }
  future = [];
  refresh();
}
function historyStep(from: string[], to: string[]) {
  if (!from.length) return;
  userEdited = true;
  to.push(snapshot());
  loadProjectState(JSON.parse(from.pop()!));
  refresh();
}
$("undo").onclick = () => historyStep(past, future);
$("redo").onclick = () => historyStep(future, past);

function halfExtent(p) {
  if (!p.rx && !p.ry) {
    const r = (p.angle * Math.PI) / 180,
      c = Math.abs(Math.cos(r)),
      s = Math.abs(Math.sin(r));
    return [(p.w * c + p.d * s) / 2, (p.w * s + p.d * c) / 2];
  }
  const m = mesh({ ...p, x: 0, y: 0, z: 0 });
  const box = new Box3().setFromObject(m, true);
  const size = box.getSize(new Vector3());
  m.geometry.dispose();
  m.material.dispose();
  return [size.x / 2, size.y / 2];
}
function placeNearFree(o, existingList) {
  const [w, d] = beds[project.bed];
  const [hx, hy] = halfExtent(o);
  const pad = 2,
    margin = 0.5;
  if (existingList.length) {
    let best = null,
      bestDist = Infinity;
    const minX = -w / 2 + hx + margin,
      maxX = w / 2 - hx - margin;
    const minY = -d / 2 + hy + margin,
      maxY = d / 2 - hy - margin;
    const existing = existingList.map((a) => ({ a, h: halfExtent(a) }));
    for (let y = minY; y <= maxY + 1e-6; y += 2) {
      const cy = Math.min(y, maxY);
      for (let x = minX; x <= maxX + 1e-6; x += 2) {
        const cx = Math.min(x, maxX);
        if (
          existing.every(
            ({ a, h: [ahx, ahy] }) =>
              Math.abs(a.x - cx) >= hx + ahx + pad ||
              Math.abs(a.y - cy) >= hy + ahy + pad,
          )
        ) {
          const dist = Math.hypot(cx - o.x, cy - o.y);
          if (dist < bestDist) {
            bestDist = dist;
            best = [cx, cy];
          }
        }
      }
    }
    if (best) {
      o.x = round2(best[0]);
      o.y = round2(best[1]);
    } else if (existingList.length === 1) {
      const a = existingList[0];
      const [ahx, ahy] = halfExtent(a);
      const spanX = 2 * ahx + 2 * hx + pad;
      const spanY = 2 * ahy + 2 * hy + pad;
      if (spanX <= w - 2 * margin && Math.max(hy, ahy) <= d / 2 - margin) {
        const left = -spanX / 2;
        a.x = round2(left + ahx);
        a.y = 0;
        o.x = round2(left + 2 * ahx + pad + hx);
        o.y = 0;
      } else if (
        spanY <= d - 2 * margin &&
        Math.max(hx, ahx) <= w / 2 - margin
      ) {
        const bottom = -spanY / 2;
        a.x = 0;
        a.y = round2(bottom + ahy);
        o.x = 0;
        o.y = round2(bottom + 2 * ahy + pad + hy);
      } else {
        o.x = round2(Math.min(maxX, Math.max(minX, o.x + 10)));
        o.y = round2(Math.min(maxY, Math.max(minY, o.y + 10)));
      }
    } else {
      o.x = round2(Math.min(maxX, Math.max(minX, o.x + 10)));
      o.y = round2(Math.min(maxY, Math.max(minY, o.y + 10)));
    }
  }
}
function add(o) {
  if (project.parts.length >= 50)
    return alert("50 parts per plate in this preview.");
  edit(() => {
    placeNearFree(o, project.parts);
    selected = project.parts.push(o) - 1;
  });
}

function arrangePlate() {
  if (!project.parts.length) return;
  edit(() => {
    const [w, d] = beds[project.bed];
    const entries = project.parts.map((p) => {
      const [hx, hy] = halfExtent(p);
      return { p, bw: hx * 2, bh: hy * 2 };
    });
    entries.sort((a, b) => Math.max(b.bw, b.bh) - Math.max(a.bw, a.bh));

    function tryPack(pad: number) {
      const free: { x: number; y: number; w: number; h: number }[] = [
        { x: 0, y: 0, w: w - 1, h: d - 1 },
      ];
      const placed: { e: (typeof entries)[0]; x: number; y: number }[] = [];
      for (const e of entries) {
        const rw = e.bw + pad,
          rh = e.bh + pad;
        let bestIdx = -1,
          bestScore = Infinity;
        for (let i = 0; i < free.length; i++) {
          const f = free[i];
          if (e.bw <= f.w + 1e-6 && e.bh <= f.h + 1e-6) {
            const score = Math.min(f.w - e.bw, f.h - e.bh) * 1000 + f.y + f.x;
            if (score < bestScore) {
              bestScore = score;
              bestIdx = i;
            }
          }
        }
        if (bestIdx === -1) return null;
        const f = free.splice(bestIdx, 1)[0];
        placed.push({ e, x: f.x + e.bw / 2, y: f.y + e.bh / 2 });
        const remW = f.w - rw,
          remH = f.h - rh;
        if (remW > 0 && remH > 0) {
          if (remW < remH) {
            free.push({ x: f.x + rw, y: f.y, w: remW, h: e.bh });
            free.push({ x: f.x, y: f.y + rh, w: f.w, h: remH });
          } else {
            free.push({ x: f.x + rw, y: f.y, w: remW, h: f.h });
            free.push({ x: f.x, y: f.y + rh, w: e.bw, h: remH });
          }
        } else if (remW > 0) {
          free.push({ x: f.x + rw, y: f.y, w: remW, h: f.h });
        } else if (remH > 0) {
          free.push({ x: f.x, y: f.y + rh, w: f.w, h: remH });
        }
      }
      return placed;
    }

    const placed = tryPack(3) || tryPack(2) || tryPack(1);
    if (placed) {
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;
      for (const { e, x, y } of placed) {
        minX = Math.min(minX, x - e.bw / 2);
        maxX = Math.max(maxX, x + e.bw / 2);
        minY = Math.min(minY, y - e.bh / 2);
        maxY = Math.max(maxY, y + e.bh / 2);
      }
      const cx = (minX + maxX) / 2,
        cy = (minY + maxY) / 2;
      for (const { e, x, y } of placed) {
        e.p.x = round2(x - cx);
        e.p.y = round2(y - cy);
        e.p.z = 0;
      }
      return;
    }
    const pad = 3;
    let curX = 0,
      curY = 0,
      rowH = 0,
      maxW = 0;
    const shelf = [];
    for (const e of entries) {
      if (curX > 0 && curX + e.bw > w - 4) {
        curX = 0;
        curY += rowH + pad;
        rowH = 0;
      }
      shelf.push({ e, x: curX + e.bw / 2, y: curY + e.bh / 2 });
      curX += e.bw + pad;
      maxW = Math.max(maxW, curX - pad);
      rowH = Math.max(rowH, e.bh);
    }
    const totalH = curY + rowH;
    for (const { e, x, y } of shelf) {
      e.p.x = round2(x - maxW / 2);
      e.p.y = round2(y - totalH / 2);
      e.p.z = 0;
    }
  });
}
$("arrange").onclick = arrangePlate;

const paths = [
  "M8 3Q12 10 6 16Q4 21 9 26H21Q26 21 24 16Q18 10 22 3ZM11 26Q8 21 12 15T12 3M17 26Q20 21 17 15T18 3",
  "M3 8L15 2L27 8V22L15 28L3 22ZM3 8L15 14L27 8M15 14V28",
  "M5 6C5 0 25 0 25 6V24C25 30 5 30 5 24ZM5 6C5 12 25 12 25 6",
  "M3 15A12 12 0 1 0 27 15A12 12 0 1 0 3 15M3 15Q15 23 27 15M15 3Q4 15 15 27",
  "M15 2L3 23C4 29 26 29 27 23Z",
  "M2 15A13 9 0 1 0 28 15A13 9 0 1 0 2 15M9 15A6 3 0 1 0 21 15A6 3 0 1 0 9 15",
  "M2 5H28V25H2ZM5 8H9V12H5ZM21 8H25V12H21ZM5 18H9V22H5ZM21 18H25V22H21Z",
  "M3 9C3 0 27 0 27 9V21C27 30 3 30 3 21ZM3 9C3 18 27 18 27 9M10 9A5 3 0 1 0 20 9A5 3 0 1 0 10 9",
  "M2 15A13 13 0 1 0 28 15A13 13 0 1 0 2 15M10 15A5 5 0 1 0 20 15A5 5 0 1 0 10 15M14 5H16V7H14ZM14 23H16V25H14ZM5 14H7V16H5ZM23 14H25V16H23Z",
  "M13 2H17V5.5L19.5 6.5L22 4L25 7L22.5 9.5L23.5 12H27V16H23.5L22.5 18.5L25 21L22 24L19.5 21.5L17 22.5V26H13V22.5L10.5 21.5L8 24L5 21L7.5 18.5L6.5 16H3V12H6.5L7.5 9.5L5 7L8 4L10.5 6.5L13 5.5ZM10 14A5 5 0 1 0 20 14A5 5 0 1 0 10 14Z",
  "M15 2L26 8.5V21.5L15 28L4 21.5V8.5ZM10 15A5 5 0 1 0 20 15A5 5 0 1 0 10 15Z",
  "M11 3H19L22 8H8ZM12 8H18V27H12ZM10 12H20M10 16H20M10 20H20M10 24H20",
  "M5 3H11V21H26V27H5Z",
];
shapes.forEach((kind, i) => {
  const b = document.createElement("button");
  b.innerHTML =
    '<svg width="30" height="30" aria-hidden="true"><path fill-rule="evenodd" d="' +
    paths[i] +
    '"/></svg>' +
    kind;
  b.onclick = () => add(part(kind));
  $("palette").append(b);
});

rebuildPrinterSelect();
$("printer").onchange = (e) => {
  edit(() => (project.bed = e.target.value));
  view();
};
$("shrinkage").onchange = (e) => {
  const v = Number(e.target.value);
  if (!Number.isFinite(v) || v < 0 || v > 3) {
    e.target.value = String(project.shrinkage || 0);
    return;
  }
  const rounded = Math.round(v * 100) / 100;
  edit(() => {
    if (rounded > 0) project.shrinkage = rounded;
    else delete project.shrinkage;
  });
};
$("shrinkPreset").onchange = (e) => {
  const v = Number(e.target.value);
  edit(() => {
    if (v > 0) project.shrinkage = v;
    else delete project.shrinkage;
  });
};

// 3D Text dialog (offline vector fonts + custom .ttf upload)
const textDialog = $("textDialog");
let customFont: any = null;
$("addTextBtn").onclick = () => {
  textDialog.showModal();
  $("txtValue").focus();
};
$("txtFont").onchange = () => {
  customFont = null;
  $("customFontName").textContent = "";
};
$("loadFontBtn").onclick = () => $("txtFontFile").click();
$("txtFontFile").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    if (f.size > 20_000_000) throw Error("Font exceeds 20 MB limit.");
    customFont = parseTTF(await f.arrayBuffer());
    $("customFontName").textContent = "Custom TTF: " + customFont.name;
  } catch (err) {
    customFont = null;
    $("customFontName").textContent = "";
    alert(err.message || "Could not load .ttf font.");
  }
};
$("cancelText").onclick = () => textDialog.close();
$("confirmText").onclick = () => {
  try {
    if (!kernel)
      throw Error("Geometry engine unavailable. Try again after loading.");
    const txt = $("txtValue").value;
    const sizeMm = $("txtSize").valueAsNumber || 14;
    const depthMm = $("txtDepth").valueAsNumber || 3;
    const baseMm = Number.isFinite($("txtBase").valueAsNumber)
      ? $("txtBase").valueAsNumber
      : 2;
    const bevelMm = Number.isFinite($("txtBevel").valueAsNumber)
      ? $("txtBevel").valueAsNumber
      : 0;
    const font = customFont || $("txtFont").value || "sans";
    const solid = createTextSolid(kernel, txt, sizeMm, depthMm, baseMm, "#47cdb6", {
      font,
      bevelMm,
    });
    textDialog.close();
    add(solid);
    view(undefined, true);
  } catch (e) {
    alert(e.message || "Could not create 3D text.");
  }
};

// Image-to-Relief / Lithophane dialog
const reliefDialog = $("reliefDialog");
let loadedRelief: { gray: Uint8Array; imgW: number; imgH: number; name: string } | null =
  null;
async function extractGrayscaleFromFile(f: File, maxDim = 256) {
  if (f.size > 25_000_000) throw Error("Image exceeds 25 MB limit.");
  const bmp = await createImageBitmap(f);
  const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
  const w = Math.max(16, Math.round(bmp.width * scale));
  const h = Math.max(16, Math.round(bmp.height * scale));
  const off = document.createElement("canvas");
  off.width = w;
  off.height = h;
  const octx = off.getContext("2d")!;
  octx.fillStyle = "#ffffff";
  octx.fillRect(0, 0, w, h);
  octx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const rgba = octx.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0; i < gray.length; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    const a = rgba[i * 4 + 3] / 255;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[i] = Math.round(lum * a + 255 * (1 - a));
  }
  return {
    gray,
    imgW: w,
    imgH: h,
    name: f.name.replace(/\.[^.]+$/, "") || "Motif",
    canvas: off,
  };
}
async function loadReliefImage(f: File) {
  const res = await extractGrayscaleFromFile(f, 256);
  loadedRelief = res;
  const pv = $("reliefPreview") as HTMLCanvasElement;
  const pctx = pv.getContext("2d")!;
  pctx.fillStyle = "#10151c";
  pctx.fillRect(0, 0, pv.width, pv.height);
  const ps = Math.min(pv.width / res.imgW, pv.height / res.imgH);
  const dw = res.imgW * ps,
    dh = res.imgH * ps;
  pctx.drawImage(res.canvas, (pv.width - dw) / 2, (pv.height - dh) / 2, dw, dh);
  $("reliefInfo").textContent = `${f.name} (${res.imgW}×${res.imgH} px sampled)`;
  if (!reliefDialog.open) reliefDialog.showModal();
}
$("addReliefBtn").onclick = () => reliefDialog.showModal();
$("pickReliefBtn").onclick = () => $("reliefFile").click();
$("reliefFile").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (f) {
    try {
      await loadReliefImage(f);
    } catch (err) {
      alert(err.message || "Could not read image file.");
    }
  }
};
$("cancelRelief").onclick = () => reliefDialog.close();
$("confirmRelief").onclick = () => {
  try {
    if (!loadedRelief) throw Error("Choose a PNG, JPG, or WebP image first.");
    const mode = $("reliefMode").value;
    const shape = $("reliefShape").value;
    const solid = createReliefSolid({
      gray: loadedRelief.gray,
      imgW: loadedRelief.imgW,
      imgH: loadedRelief.imgH,
      widthMm: $("relW").valueAsNumber || 80,
      baseMm: $("relBase").valueAsNumber || 0.8,
      reliefMm: $("relDepth").valueAsNumber || 2.6,
      borderMm: Number.isFinite($("relBorder").valueAsNumber)
        ? $("relBorder").valueAsNumber
        : 2,
      resolution: Number($("relRes").value) || 100,
      mode,
      shape,
      color: mode === "lithophane" ? "#ebe7dc" : "#d8c48c",
      name: (mode === "lithophane" ? "Litho: " : "Relief: ") + loadedRelief.name,
    });
    reliefDialog.close();
    add(solid);
    view(undefined, true);
  } catch (e) {
    alert(e.message || "Could not generate relief solid.");
  }
};

// 2D Profile Sketcher dialog (Extrude & 360° Revolve)
const sketchDialog = $("sketchDialog");
const skCanvas = $("sketchCanvas") as HTMLCanvasElement;
const skCtx = skCanvas.getContext("2d")!;
let skPoints: [number, number, number][] = SKETCH_PRESETS.bracket.points.map(
  (p) => [p[0], p[1], p[2] || 0],
);
let skConstraints: any[] = [];
let editingFeatureIndex: number | null = null;
let skDragIdx = -1;
const SK_SCALE = 3.2; // px per mm
const SK_OX = 140; // origin x (revolve axis)
const SK_OY = 215; // origin y (z = 0 / bottom)
const skToPx = (x: number, y: number) => [
  SK_OX + x * SK_SCALE,
  SK_OY - y * SK_SCALE,
];
const skToMm = (px: number, py: number): [number, number, number] => {
  let x = (px - SK_OX) / SK_SCALE;
  let y = (SK_OY - py) / SK_SCALE;
  if ($("skSnap").checked) {
    x = Math.round(x / 2) * 2;
    y = Math.round(y / 2) * 2;
  } else {
    x = Math.round(x * 2) / 2;
    y = Math.round(y * 2) / 2;
  }
  return [x, y, 0];
};
function applySketchConstraintsNow() {
  if (!skConstraints.length || skPoints.length < 2) return;
  const res = solveSketchConstraints(skPoints, skConstraints, 40);
  skPoints = res.points;
}
function renderSketchConstraints() {
  const segSel = $("skCstSeg");
  if (segSel) {
    const prev = segSel.value;
    segSel.replaceChildren();
    for (let i = 0; i < skPoints.length; i++) {
      const j = (i + 1) % skPoints.length;
      if (skPoints.length < 2) break;
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = `P${i + 1}–P${j + 1}`;
      segSel.append(opt);
    }
    if (prev && Number(prev) < skPoints.length) segSel.value = prev;
  }
  const list = $("skCstList");
  if (!list) return;
  list.replaceChildren();
  skConstraints.forEach((c, idx) => {
    const chip = document.createElement("span");
    chip.className = "cst-chip";
    const lbl =
      c.type === "horizontal"
        ? `P${c.a + 1}–P${c.b + 1} H`
        : c.type === "vertical"
          ? `P${c.a + 1}–P${c.b + 1} V`
          : c.type === "length"
            ? `P${c.a + 1}–P${c.b + 1} ${c.value}mm`
            : c.type;
    const txt = document.createTextNode(lbl);
    const rm = document.createElement("button");
    rm.type = "button";
    rm.textContent = "×";
    rm.onclick = () => {
      skConstraints.splice(idx, 1);
      renderSketchConstraints();
    };
    chip.append(txt, rm);
    list.append(chip);
  });
}
function renderSketchTable() {
  const host = $("skTable");
  if (!host) return;
  host.replaceChildren();
  skPoints.forEach((pt, idx) => {
    const row = document.createElement("div");
    row.className = "sk-row";
    const num = document.createElement("span");
    num.textContent = String(idx + 1);
    const makeNum = (col: 0 | 1 | 2, step: string, min = "-200", max = "200") => {
      const inp = document.createElement("input");
      inp.type = "number";
      inp.step = step;
      inp.min = min;
      inp.max = max;
      inp.value = String(pt[col] ?? 0);
      inp.oninput = () => {
        const val = inp.valueAsNumber;
        if (Number.isFinite(val)) {
          skPoints[idx][col] = col === 2 ? Math.max(0, Math.min(40, val)) : val;
          drawSketch();
        }
      };
      inp.onchange = () => {
        if (skConstraints.length && col !== 2) {
          applySketchConstraintsNow();
          renderSketchTable();
          drawSketch();
        }
      };
      return inp;
    };
    const del = document.createElement("button");
    del.type = "button";
    del.textContent = "×";
    del.title = "Remove point";
    del.onclick = () => {
      skPoints.splice(idx, 1);
      skConstraints = skConstraints.filter(
        (c) => (c.a ?? 0) < skPoints.length && (c.b ?? 0) < skPoints.length,
      );
      renderSketchTable();
      drawSketch();
    };
    row.append(
      num,
      makeNum(0, "0.5"),
      makeNum(1, "0.5"),
      makeNum(2, "0.5", "0", "40"),
      del,
    );
    host.append(row);
  });
  renderSketchConstraints();
}
function syncSketchModeUI() {
  const rev = $("skMode").value === "revolve";
  $("skExtrudeOpts").hidden = rev;
  $("skRevolveOpts").hidden = !rev;
  renderSketchTable();
  drawSketch();
}
function drawSketch() {
  const W = skCanvas.width,
    H = skCanvas.height;
  skCtx.clearRect(0, 0, W, H);
  // Subtle mm grid (every 10 mm)
  skCtx.strokeStyle = "#1d2631";
  skCtx.lineWidth = 1;
  skCtx.beginPath();
  for (let gx = -40; gx <= 80; gx += 10) {
    const [px] = skToPx(gx, 0);
    skCtx.moveTo(px, 0);
    skCtx.lineTo(px, H);
  }
  for (let gy = -20; gy <= 80; gy += 10) {
    const [, py] = skToPx(0, gy);
    skCtx.moveTo(0, py);
    skCtx.lineTo(W, py);
  }
  skCtx.stroke();
  // Axes
  skCtx.strokeStyle = "#3e4e63";
  skCtx.beginPath();
  skCtx.moveTo(0, SK_OY);
  skCtx.lineTo(W, SK_OY);
  skCtx.stroke();
  // Revolve / Y axis
  skCtx.save();
  const isRev = $("skMode").value === "revolve";
  skCtx.strokeStyle = isRev ? "#ffb458" : "#3e4e63";
  if (isRev) skCtx.setLineDash([5, 4]);
  skCtx.beginPath();
  skCtx.moveTo(SK_OX, 0);
  skCtx.lineTo(SK_OX, H);
  skCtx.stroke();
  skCtx.restore();
  if (isRev) {
    skCtx.fillStyle = "#ffb458";
    skCtx.font = "10px sans-serif";
    skCtx.fillText("Axis", SK_OX + 4, 12);
  }
  if (skPoints.length) {
    const drawPoly =
      skPoints.length >= 3 ? expandFilletedProfile(skPoints, 6) : skPoints;
    skCtx.beginPath();
    drawPoly.forEach(([x, y], i) => {
      const [px, py] = skToPx(x, y);
      if (i === 0) skCtx.moveTo(px, py);
      else skCtx.lineTo(px, py);
    });
    if (skPoints.length >= 3) {
      skCtx.closePath();
      skCtx.fillStyle = "rgba(84, 223, 194, 0.16)";
      skCtx.fill();
    }
    skCtx.strokeStyle = "#54dfc2";
    skCtx.lineWidth = 2;
    skCtx.stroke();
    skPoints.forEach(([x, y], i) => {
      const [px, py] = skToPx(x, y);
      skCtx.beginPath();
      skCtx.arc(px, py, i === skDragIdx ? 5 : 3.5, 0, Math.PI * 2);
      skCtx.fillStyle = i === 0 ? "#ffb458" : "#77ead2";
      skCtx.fill();
    });
  }
}
function skCanvasCoords(e: PointerEvent) {
  const rect = skCanvas.getBoundingClientRect();
  return [
    (e.clientX - rect.left) * (skCanvas.width / rect.width),
    (e.clientY - rect.top) * (skCanvas.height / rect.height),
  ];
}
skCanvas.onpointerdown = (e) => {
  const [px, py] = skCanvasCoords(e);
  const hit = skPoints.findIndex(([x, y]) => {
    const [vx, vy] = skToPx(x, y);
    return Math.hypot(vx - px, vy - py) <= 9;
  });
  if (hit >= 0) {
    skDragIdx = hit;
    skCanvas.setPointerCapture(e.pointerId);
    drawSketch();
  } else {
    skPoints.push(skToMm(px, py));
    renderSketchTable();
    drawSketch();
  }
};
skCanvas.onpointermove = (e) => {
  const [px, py] = skCanvasCoords(e);
  const [mx, my] = skToMm(px, py);
  $("skCoords").textContent = `${mx}, ${my} mm`;
  if (skDragIdx >= 0) {
    skPoints[skDragIdx][0] = mx;
    skPoints[skDragIdx][1] = my;
    drawSketch();
  }
};
skCanvas.onpointerup = () => {
  if (skDragIdx >= 0) {
    if (skConstraints.length) applySketchConstraintsNow();
    renderSketchTable();
  }
  skDragIdx = -1;
  drawSketch();
};
$("skPreset").onchange = () => {
  const p = SKETCH_PRESETS[$("skPreset").value];
  if (p) {
    skPoints = p.points.map((pt) => [pt[0], pt[1], pt[2] || 0]);
    skConstraints = [];
    $("skMode").value = p.mode;
    syncSketchModeUI();
  }
};
$("skMode").onchange = syncSketchModeUI;
$("skAddPt").onclick = () => {
  const last = skPoints[skPoints.length - 1] || [0, 0, 0];
  skPoints.push([last[0] + 10, last[1], 0]);
  renderSketchTable();
  drawSketch();
};
$("skUndo").onclick = () => {
  skPoints.pop();
  skConstraints = skConstraints.filter(
    (c) => (c.a ?? 0) < skPoints.length && (c.b ?? 0) < skPoints.length,
  );
  renderSketchTable();
  drawSketch();
};
$("skClear").onclick = () => {
  skPoints = [];
  skConstraints = [];
  renderSketchTable();
  drawSketch();
};
const selectedSeg = () => {
  if (skPoints.length < 2) return null;
  const a = Math.max(0, Math.min(skPoints.length - 1, Number($("skCstSeg").value) || 0));
  const b = (a + 1) % skPoints.length;
  return { a, b };
};
$("skCstH").onclick = () => {
  const seg = selectedSeg();
  if (!seg) return;
  skConstraints.push({ type: "horizontal", a: seg.a, b: seg.b });
  applySketchConstraintsNow();
  renderSketchTable();
  drawSketch();
};
$("skCstV").onclick = () => {
  const seg = selectedSeg();
  if (!seg) return;
  skConstraints.push({ type: "vertical", a: seg.a, b: seg.b });
  applySketchConstraintsNow();
  renderSketchTable();
  drawSketch();
};
$("skCstL").onclick = () => {
  const seg = selectedSeg();
  const val = $("skCstLen").valueAsNumber;
  if (!seg || !Number.isFinite(val) || val < 1 || val > 200) {
    alert("Enter a segment length between 1 and 200 mm.");
    return;
  }
  skConstraints.push({ type: "length", a: seg.a, b: seg.b, value: val });
  applySketchConstraintsNow();
  renderSketchTable();
  drawSketch();
};
$("skCstClear").onclick = () => {
  skConstraints = [];
  renderSketchConstraints();
};

function commitCadSolid(solid: any) {
  if (editingFeatureIndex !== null && project.parts[editingFeatureIndex]) {
    const idx = editingFeatureIndex;
    const prev = project.parts[idx];
    editingFeatureIndex = null;
    edit(() => {
      project.parts[idx] = {
        ...solid,
        x: prev.x,
        y: prev.y,
        z: prev.z,
        rx: prev.rx || 0,
        ry: prev.ry || 0,
        angle: prev.angle || 0,
        name: prev.name || solid.name,
        color: prev.color || solid.color,
        ...(prev.extruder > 1 ? { extruder: prev.extruder } : {}),
      };
      selected = idx;
    });
  } else {
    add(solid);
    view(undefined, true);
  }
}

$("addSketchBtn").onclick = () => {
  editingFeatureIndex = null;
  sketchDialog.showModal();
  syncSketchModeUI();
};
$("cancelSketch").onclick = () => {
  editingFeatureIndex = null;
  sketchDialog.close();
};
$("confirmSketch").onclick = () => {
  try {
    if (!kernel)
      throw Error("Geometry engine unavailable. Try again after loading.");
    const mode = $("skMode").value;
    const presetName = $("skPreset").options[$("skPreset").selectedIndex]?.text
      ?.split(" (")[0];
    const solid = createSketchSolid(kernel, {
      points: skPoints,
      constraints: skConstraints,
      mode,
      heightMm: $("skHeight").valueAsNumber || 12,
      twistDeg: $("skTwist").valueAsNumber || 0,
      scaleTop: $("skScaleTop").valueAsNumber || 1,
      revolveDeg: $("skRevDeg").valueAsNumber || 360,
      segments: $("skRevSeg").valueAsNumber || 48,
      color: mode === "revolve" ? "#74b9ff" : "#47cdb6",
      name: (mode === "revolve" ? "Revolve: " : "Extrude: ") + (presetName || "Sketch"),
    });
    sketchDialog.close();
    commitCadSolid(solid);
  } catch (e) {
    alert(e.message || "Could not create sketch solid.");
  }
};

// Loft dialog
const loftDialog = $("loftDialog");
$("addLoftBtn").onclick = () => {
  editingFeatureIndex = null;
  loftDialog.showModal();
};
$("cancelLoft").onclick = () => {
  editingFeatureIndex = null;
  loftDialog.close();
};
$("confirmLoft").onclick = () => {
  try {
    const bs = $("lfBotShape").value;
    const ts = $("lfTopShape").value;
    const solid = createLoftSolid({
      bottomShape: bs,
      bottomW: $("lfBotW").valueAsNumber || 40,
      bottomD: $("lfBotD").valueAsNumber || 40,
      topShape: ts,
      topW: $("lfTopW").valueAsNumber || 24,
      topD: $("lfTopD").valueAsNumber || 24,
      heightMm: $("lfHeight").valueAsNumber || 45,
      twistDeg: $("lfTwist").valueAsNumber || 0,
      wallMm: Number.isFinite($("lfWall").valueAsNumber)
        ? $("lfWall").valueAsNumber
        : 0,
      color: "#54b8df",
      name: `Loft: ${bs}→${ts}`,
    });
    loftDialog.close();
    commitCadSolid(solid);
  } catch (e) {
    alert(e.message || "Could not create loft solid.");
  }
};

// Curved Pipe / Sweep dialog
const pipeDialog = $("pipeDialog");
$("addPipeBtn").onclick = () => {
  editingFeatureIndex = null;
  pipeDialog.showModal();
};
$("cancelPipe").onclick = () => {
  editingFeatureIndex = null;
  pipeDialog.close();
};
$("confirmPipe").onclick = () => {
  try {
    const preset = $("ppPreset").value;
    const solid = createPipeSolid({
      pathPreset: preset,
      profile: $("ppProfile").value,
      outerDia: $("ppDia").valueAsNumber || 20,
      wallMm: Number.isFinite($("ppWall").valueAsNumber)
        ? $("ppWall").valueAsNumber
        : 2.5,
      radiusMm: $("ppRadius").valueAsNumber || 28,
      lengthMm: $("ppLength").valueAsNumber || 50,
      color: "#54b8df",
      name: "Pipe: " + preset,
    });
    pipeDialog.close();
    commitCadSolid(solid);
  } catch (e) {
    alert(e.message || "Could not create pipe solid.");
  }
};

// Cylindrical Surface Wrap dialog
const wrapDialog = $("wrapDialog");
let loadedWrapImg: { gray: Uint8Array; imgW: number; imgH: number; name: string } | null =
  null;
function syncWrapModeUI() {
  const isImg = $("wrMode").value === "image";
  $("wrTextOpts").hidden = isImg;
  $("wrImgOpts").hidden = !isImg;
}
$("wrMode").onchange = syncWrapModeUI;
$("addWrapBtn").onclick = () => {
  editingFeatureIndex = null;
  syncWrapModeUI();
  wrapDialog.showModal();
};
$("pickWrapImgBtn").onclick = () => $("wrapImgFile").click();
$("wrapImgFile").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    const res = await extractGrayscaleFromFile(f, 200);
    loadedWrapImg = res;
    $("wrapImgInfo").textContent = `${f.name} (${res.imgW}×${res.imgH} px)`;
  } catch (err) {
    alert(err.message || "Could not read motif image.");
  }
};
$("cancelWrap").onclick = () => {
  editingFeatureIndex = null;
  wrapDialog.close();
};
$("confirmWrap").onclick = () => {
  try {
    if (!kernel)
      throw Error("Geometry engine unavailable. Try again after loading.");
    const mode = $("wrMode").value;
    const effect = $("wrEffect").value;
    const fontKey = $("wrFont").value || "sans";
    const solid = createCylindricalWrapSolid(kernel, {
      mode,
      effect,
      cylDia: $("wrDia").valueAsNumber || 54,
      cylHeight: $("wrHeight").valueAsNumber || 50,
      wallMm: Number.isFinite($("wrWall").valueAsNumber)
        ? $("wrWall").valueAsNumber
        : 3,
      depthMm: $("wrDepth").valueAsNumber || 1.6,
      text: $("wrText").value,
      font: customFont || fontKey,
      fontSize: $("wrFontSize").valueAsNumber || 12,
      gray: loadedWrapImg?.gray || null,
      imgW: loadedWrapImg?.imgW || 0,
      imgH: loadedWrapImg?.imgH || 0,
      arcDeg: $("wrArc").valueAsNumber || 180,
      includeBase: $("wrBase").checked,
      color: "#e0a96d",
      name:
        (effect === "emboss" ? "Emboss: " : "Deboss: ") +
        (mode === "image"
          ? loadedWrapImg?.name || "Motif"
          : $("wrText").value.trim() || "Wrap"),
    });
    wrapDialog.close();
    commitCadSolid(solid);
  } catch (e) {
    alert(e.message || "Could not create cylindrical wrap solid.");
  }
};

// Organic Sculpt base button
$("addSculptBtn").onclick = () => {
  try {
    const clay = createSculptBase("sphere", 48, 3);
    add(clay);
    view(undefined, true);
    setGizmoMode("sculpt");
  } catch (e) {
    alert(e.message || "Could not create sculpt base.");
  }
};

// Calibration Test-Plate Generator dialog
const calibDialog = $("calibDialog");
const CALIB_DESCS: Record<string, string> = {
  tolerance:
    "Prints a 6-bore precision gauge bar (8.10–8.40 mm) and matching Ø8.00 mm test pin to measure your printer's exact fit tolerance.",
  xycross:
    "Exact 100.0 × 100.0 × 6.0 mm X/Y caliper cross with Ø20.0 mm center bore for calibrating material XY shrinkage %.",
  overhang:
    "Stepped 35°, 45°, 55°, and 65° overhang ramps paired with a 20 mm bridge span arch.",
  retraction:
    "Twin 32 mm tapered towers spaced 28 mm apart to tune retraction distance, wipe, and Z-hop.",
};
$("calibType").onchange = () => {
  $("calibDesc").textContent = CALIB_DESCS[$("calibType").value] || "";
};
$("addCalibBtn").onclick = () => calibDialog.showModal();
$("cancelCalib").onclick = () => calibDialog.close();
$("confirmCalib").onclick = () => {
  try {
    if (!kernel)
      throw Error("Geometry engine unavailable. Try again after loading.");
    const items = createCalibrationParts(kernel, $("calibType").value);
    calibDialog.close();
    edit(() => {
      const start = project.parts.length;
      for (const item of items) project.parts.push(item);
      selected = start;
    });
    view(undefined, true);
  } catch (e) {
    alert(e.message || "Could not generate calibration test plate.");
  }
};

// AMS Filaments & Height Color Swaps dialog
const amsDialog = $("amsDialog");
function renderAmsDialog() {
  const slots = getAmsSlots();
  const host = $("amsSlots");
  host.replaceChildren();
  slots.forEach((slot: any, idx: number) => {
    const row = document.createElement("div");
    row.className = "ams-slot-row";
    const lbl = document.createElement("span");
    lbl.textContent = `Slot ${idx + 1}`;
    const col = document.createElement("input");
    col.type = "color";
    col.value = slot.color;
    col.onchange = () => {
      edit(() => {
        const next = getAmsSlots();
        next[idx].color = col.value;
        project.ams = next;
      });
      renderAmsDialog();
    };
    const mat = document.createElement("select");
    for (const m of ["PLA", "PETG", "ABS", "TPU"]) {
      const opt = document.createElement("option");
      opt.value = m;
      opt.textContent = m;
      if (slot.material === m) opt.selected = true;
      mat.append(opt);
    }
    mat.onchange = () => {
      edit(() => {
        const next = getAmsSlots();
        next[idx].material = mat.value;
        project.ams = next;
      });
    };
    row.append(lbl, col, mat);
    host.append(row);
  });

  const swapHost = $("amsSwapList");
  swapHost.replaceChildren();
  const swaps = Array.isArray(project.colorSwaps) ? project.colorSwaps : [];
  if (!swaps.length) {
    const empty = document.createElement("small");
    empty.style.color = "#7e92a8";
    empty.textContent = "No height color swaps scheduled.";
    swapHost.append(empty);
    return;
  }
  swaps.forEach((sw: any, idx: number) => {
    const row = document.createElement("div");
    row.className = "swap-item";
    const info = document.createElement("span");
    info.textContent = `Z ${sw.zMm} mm → Slot ${sw.slot}`;
    const rm = document.createElement("button");
    rm.type = "button";
    rm.textContent = "×";
    rm.onclick = () => {
      edit(() => {
        project.colorSwaps.splice(idx, 1);
      });
      renderAmsDialog();
    };
    row.append(info, rm);
    swapHost.append(row);
  });
}
$("amsBtn").onclick = () => {
  renderAmsDialog();
  amsDialog.showModal();
};
$("addSwapBtn").onclick = () => {
  const zMm = $("swapZ").valueAsNumber;
  const slot = Number($("swapSlot").value);
  if (!Number.isFinite(zMm) || zMm <= 0 || zMm > 1000) {
    alert("Enter a swap height between 0.2 and 1000 mm.");
    return;
  }
  edit(() => {
    const list = Array.isArray(project.colorSwaps)
      ? [...project.colorSwaps]
      : [];
    list.push({ zMm: Math.round(zMm * 100) / 100, slot });
    list.sort((a, b) => a.zMm - b.zMm);
    project.colorSwaps = list;
  });
  renderAmsDialog();
};
$("closeAms").onclick = () => amsDialog.close();


// Custom Printer dialog
const printerDialog = $("printerDialog");
$("addPrinterBtn").onclick = () => {
  printerDialog.showModal();
  $("cpName").focus();
};
$("cancelPrinter").onclick = () => printerDialog.close();
$("confirmPrinter").onclick = () => {
  const name = ($("cpName").value || "").trim().slice(0, 32);
  const w = Math.round($("cpW").valueAsNumber);
  const d = Math.round($("cpD").valueAsNumber);
  const h = Math.round($("cpH").valueAsNumber);
  const type = $("cpType").value === "Resin" ? "Resin" : "FDM";
  if (!name) return alert("Enter a printer name.");
  if (builtInBeds.has(name)) return alert("Choose a unique name (not a built-in printer).");
  if (![w, d, h].every((n) => Number.isFinite(n) && n >= 50 && n <= 1000))
    return alert("Dimensions must be between 50 and 1000 mm.");
  beds[name] = [w, d, h, type];
  saveCustomBeds();
  rebuildPrinterSelect();
  printerDialog.close();
  $("cpName").value = "";
  edit(() => (project.bed = name));
  view();
};

function renderPlateTabs() {
  const el = $("plateTabs");
  if (!el) return;
  el.replaceChildren();
  plates.forEach((_, idx) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = "Plate " + (idx + 1);
    b.className = idx === activePlate ? "active" : "";
    b.onclick = () => {
      if (idx === activePlate) return;
      plates[activePlate] = project.parts;
      activePlate = idx;
      project.parts = plates[activePlate];
      selected = 0;
      clearMeasure();
      refresh();
    };
    el.append(b);
  });
  if (plates.length < 10) {
    const addB = document.createElement("button");
    addB.type = "button";
    addB.textContent = "+";
    addB.title = "Add plate";
    addB.onclick = () => {
      edit(() => {
        plates[activePlate] = project.parts;
        plates.push([]);
        activePlate = plates.length - 1;
        project.parts = plates[activePlate];
        selected = 0;
      });
    };
    el.append(addB);
  }
}

function clear(group) {
  for (const item of group.children) {
    item.geometry?.dispose();
    if (Array.isArray(item.material))
      item.material.forEach((m) => m.dispose());
    else item.material?.dispose();
  }
  group.clear();
}
function explainInvalid(o, k, v) {
  if (k === "name") return "Name must be 80 characters or fewer.";
  if (k === "color") return "Enter a valid 6-digit hex colour (e.g. #47cdb6).";
  if (!Number.isFinite(v)) return "Enter a valid number.";
  if (["w", "d", "h"].includes(k))
    return "Width, Depth and Height must be between 1 and 1000 mm.";
  if (["x", "y", "z"].includes(k))
    return "Position values must be between -1000 and 1000 mm.";
  if (k === "rx" || k === "ry" || k === "angle" || k === "twist")
    return "Rotation and twist must be between -1000 and 1000 degrees.";
  if (k === "holes")
    return "Hole count must be a whole number from 2 to 24 and holes must not touch.";
  if (k === "bore")
    return o.kind === "Plate"
      ? "Hole Ø must be at least 0.2 mm and fit within the corner inset and part size."
      : "Bore Ø must be at least 0.2 mm and smaller than the part width, depth and pitch circle.";
  if (k === "inset")
    return "Inset must be greater than half Hole Ø, at least Corner R, and fit inside the plate.";
  if (k === "radius")
    return "Corner R must be between 0 mm and the hole Inset.";
  if (k === "pcd")
    return "Pitch Ø must be larger than Bore Ø + Hole Ø and keep bolt holes inside the flange without touching.";
  if (k === "bolt")
    return "Bolt hole Ø must be at least 0.2 mm and fit around the pitch circle without touching.";
  if (k === "teeth")
    return "Teeth count must be a whole number from 6 to 48.";
  if (k === "pressureAngle")
    return "Pressure angle must be between 14.5° and 25° (standard is 20°).";
  if (k === "helix")
    return "Helix angle must be between -45° and 45° (0° for spur gear).";
  if (k === "shaft")
    return "Shaft Ø must be between 2 mm and 92% of the head width/depth.";
  if (k === "pitch")
    return o.kind === "HexNut"
      ? "Thread pitch must be 0 (smooth bore) or between 0.5 and 6 mm (≤ half nut height)."
      : "Thread pitch must be between 0.5 and 6 mm (≤ half shaft Ø).";
  if (k === "headH")
    return "Head height must be between 0 (stud) and total height minus thread length.";
  if (k === "clearance")
    return "Thread clearance must be between 0 and 1 mm (0.2–0.3 mm typical for FDM).";
  if (k === "holeTol")
    return "Hole tolerance must be between 0 and 0.8 mm and keep wall thickness clear.";
  if (k === "wall")
    return "Wall thickness must be at least 1 mm and leave space inside the bracket.";
  if (k === "bevel")
    return "Bevel must be between 0 and 5 mm (at most 35% of part thickness and clear of holes).";
  return "Value is out of range for this shape.";
}
let toolHighlight: BoxHelper | null = null;
function updateToolHighlight() {
  if (toolHighlight) {
    overlay.remove(toolHighlight);
    toolHighlight.geometry.dispose();
    (toolHighlight.material as Material).dispose();
    toolHighlight = null;
  }
  const el = $("tool");
  if (!el) return;
  const j = Number(el.value);
  const target = objects.children[j];
  if (target) {
    toolHighlight = new BoxHelper(target, 0xffb458);
    overlay.add(toolHighlight);
  }
  draw();
}
function displayName(o, i) {
  return o.name || o.kind + " " + (i + 1);
}
function buildPlateCage(w: number, d: number, h: number) {
  clear(plate);
  const base = new Mesh(
    new BoxGeometry(w, d, 3),
    new MeshStandardMaterial({ color: 0x252f3b }),
  );
  base.position.z = -1.55;
  plate.add(base);
  const points = [];
  for (let x = -Math.floor(w / 20) * 10; x <= w / 2; x += 10)
    points.push(x, -d / 2, 0, x, d / 2, 0);
  for (let y = -Math.floor(d / 20) * 10; y <= d / 2; y += 10)
    points.push(-w / 2, y, 0, w / 2, y, 0);
  const lines = new BufferGeometry();
  lines.setAttribute("position", new Float32BufferAttribute(points, 3));
  plate.add(
    new LineSegments(lines, new LineBasicMaterial({ color: 0x465563 })),
  );
  const hx = w / 2,
    hy = d / 2;
  const cagePts = [
    -hx, -hy, 0, -hx, -hy, h,
    hx, -hy, 0, hx, -hy, h,
    hx, hy, 0, hx, hy, h,
    -hx, hy, 0, -hx, hy, h,
    -hx, -hy, h, hx, -hy, h,
    hx, -hy, h, hx, hy, h,
    hx, hy, h, -hx, hy, h,
    -hx, hy, h, -hx, -hy, h,
  ];
  const cageGeo = new BufferGeometry();
  cageGeo.setAttribute("position", new Float32BufferAttribute(cagePts, 3));
  plate.add(
    new LineSegments(
      cageGeo,
      new LineBasicMaterial({ color: 0x3b4d61, transparent: true, opacity: 0.45 }),
    ),
  );
  const frontGeo = new BufferGeometry();
  frontGeo.setAttribute(
    "position",
    new Float32BufferAttribute([-22, -hy - 0.5, 0.2, 22, -hy - 0.5, 0.2], 3),
  );
  plate.add(
    new LineSegments(frontGeo, new LineBasicMaterial({ color: 0x54dfc2 })),
  );
  const xGeo = new BufferGeometry();
  xGeo.setAttribute(
    "position",
    new Float32BufferAttribute([0, 0, 0.25, 25, 0, 0.25], 3),
  );
  plate.add(
    new LineSegments(xGeo, new LineBasicMaterial({ color: 0xe06c75 })),
  );
  const yGeo = new BufferGeometry();
  yGeo.setAttribute(
    "position",
    new Float32BufferAttribute([0, 0, 0.25, 0, 25, 0.25], 3),
  );
  plate.add(
    new LineSegments(yGeo, new LineBasicMaterial({ color: 0x65e2a0 })),
  );
}

function buildEditor() {
  const editor = $("editor");
  const editorAside = editor.closest("aside");
  const savedScroll = editorAside ? editorAside.scrollTop : 0;
  const active = document.activeElement as HTMLElement | null;
  const activeField =
    active && editor.contains(active) ? active.dataset.field || active.id : "";
  const openDetails = new Set<string>(
    Array.from(editor.querySelectorAll("details[open]"))
      .map((d: any) => d.id)
      .filter(Boolean),
  );
  editor.replaceChildren();
  const o = project.parts[selected];
  if (o) {
    const titleEl = document.createElement("h2");
    titleEl.textContent = displayName(o, selected);
    const metaEl = document.createElement("p");
    metaEl.className = "meta-chip";
    const printChip = document.createElement("div");
    printChip.className = "print-chip";
    try {
      const a = analyzePart(o);
      metaEl.textContent = `${a.triangles.toLocaleString()} tris · ${a.volumeCm3.toFixed(2)} cm³`;
      if (o.kind === "Gear") {
        const mod = Math.min(o.w, o.d) / (o.teeth + 2);
        const pd = mod * o.teeth;
        metaEl.textContent += ` · m=${mod.toFixed(2)} · Pitch Ø ${pd.toFixed(1)}`;
      }
      if (a.watertight) {
        printChip.textContent = `✓ Watertight · ${a.overhangPct}% overhang · ${a.bedContactMm2} mm² bed`;
        if (a.overhangPct > 20) printChip.classList.add("warn");
      } else {
        printChip.classList.add("warn");
        printChip.textContent = `⚠ ${a.openEdges} open / ${a.nonManifoldEdges} non-manifold `;
        const repBtn = document.createElement("button");
        repBtn.id = "repairBtn";
        repBtn.textContent = "Repair";
        repBtn.onclick = () => {
          try {
            if (!kernel)
              throw Error("Geometry engine unavailable. Try again after loading.");
            const fixed = repairMesh(kernel, o);
            edit(() => (project.parts[selected] = fixed));
          } catch (e) {
            $("fieldError").textContent = e.message || "Repair failed.";
          }
        };
        printChip.append(repBtn);
      }
    } catch {}
    const errEl = document.createElement("p");
    errEl.id = "fieldError";
    errEl.setAttribute("role", "alert");
    editor.append(titleEl, metaEl, printChip, errEl);

    function fields(title, keys, labels) {
      const row = document.createElement("section");
      editor.insertAdjacentHTML("beforeend", "<h3>" + title + "</h3>");
      editor.append(row);
      keys.forEach((k, i) => {
        const label = document.createElement("label");
        label.textContent = labels[i];
        const input = document.createElement("input");
        input.type =
          k === "color" ? "color" : k === "name" ? "text" : "number";
        input.dataset.field = k;
        if (k === "name") {
          input.value = o.name || "";
          input.placeholder = o.kind + " " + (selected + 1);
          input.maxLength = 80;
        } else {
          input.value = String(
            k === "pressureAngle"
              ? (o[k] ?? 20)
              : k === "clearance"
                ? (o[k] ?? 0.25)
                : (o[k] ?? 0),
          );
        }
        if (k === "holes") {
          input.step = "1";
          input.min = "2";
          input.max = "24";
        } else if (k === "teeth") {
          input.step = "1";
          input.min = "6";
          input.max = "48";
        } else if (k === "pressureAngle") {
          input.step = "0.5";
          input.min = "14.5";
          input.max = "25";
        } else if (k === "helix") {
          input.step = "1";
          input.min = "-45";
          input.max = "45";
        } else if (k === "shaft") {
          input.step = "0.5";
          input.min = "2";
        } else if (k === "pitch") {
          input.step = "0.25";
          input.min = "0";
          input.max = "6";
        } else if (k === "headH") {
          input.step = "0.5";
          input.min = "0";
        } else if (k === "clearance") {
          input.step = "0.05";
          input.min = "0";
          input.max = "1";
        } else if (k === "holeTol") {
          input.step = "0.05";
          input.min = "0";
          input.max = "0.8";
        } else if (["w", "d", "h"].includes(k)) {
          input.step = "any";
          input.min = "1";
          input.max = "1000";
        } else if (["x", "y", "z", "rx", "ry", "angle", "twist"].includes(k)) {
          input.step = "any";
          input.min = "-1000";
          input.max = "1000";
        } else if (["bore", "pcd", "bolt", "inset"].includes(k)) {
          input.step = "any";
          input.min = "0.2";
        } else if (k === "wall") {
          input.step = "any";
          input.min = "1";
        } else if (k === "bevel") {
          input.step = "0.1";
          input.min = "0";
          input.max = "5";
        } else if (k === "radius") {
          input.step = "any";
          input.min = "0";
        } else if (k !== "color" && k !== "name") {
          input.step = "any";
        }
        input.onchange = () => {
          const raw =
            k === "color"
              ? input.value
              : k === "name"
                ? input.value.trim() || undefined
                : input.valueAsNumber;
          const v = k === "holeTol" && raw === 0 ? undefined : raw;
          const test = structuredClone(project);
          if (v === undefined) delete test.parts[selected][k];
          else test.parts[selected][k] = v;
          if (!valid(test)) {
            input.value = k === "name" ? o.name || "" : String(o[k] ?? 0);
            $("fieldError").textContent = explainInvalid(o, k, raw);
            input.focus();
            return;
          }
          $("fieldError").textContent = "";
          edit(() => {
            if (v === undefined) delete o[k];
            else o[k] = v;
          });
        };
        label.append(input);
        row.append(label);
      });
    }
    fields("Identity", ["name", "color"], ["Label", "Colour"]);
    fields("Dimensions · mm", ["w", "d", "h"], ["Width", "Depth", "Height"]);
    if (o.kind === "Plate")
      fields(
        "Drilling & edge · mm",
        ["bore", "inset", "radius", "bevel"],
        ["Hole Ø", "Inset", "Corner R", "Bevel"],
      );
    if (o.kind === "Bushing")
      fields("Bore & edge · mm", ["bore", "bevel"], ["Bore Ø", "Bevel"]);
    if (o.kind === "Flange") {
      fields(
        "Bolt circle · mm",
        ["bore", "pcd", "bolt"],
        ["Bore Ø", "Pitch Ø", "Hole Ø"],
      );
      fields(
        "Pattern & edge",
        ["holes", "bevel"],
        ["Holes (2–24)", "Bevel mm"],
      );
    }
    if (o.kind === "Gear") {
      fields(
        "Gear teeth & bore",
        ["bore", "teeth", "bevel"],
        ["Bore Ø", "Teeth (6–48)", "Bevel"],
      );
      fields(
        "Involute & helix",
        ["pressureAngle", "helix"],
        ["Pressure °", "Helix °"],
      );
    }
    if (o.kind === "HexNut") {
      fields("Hex bore & threads", ["bore", "pitch"], ["Bore Ø", "Pitch"]);
      fields("Thread fit & edge", ["clearance", "bevel"], ["Clearance", "Bevel"]);
      const nutPresets = document.createElement("div");
      nutPresets.className = "preset-row";
      for (const [label, spec] of [
        ["Smooth", { pitch: 0 }],
        ["M6", { w: 11.5, d: 10, h: 5, bore: 6, pitch: 1, clearance: 0.25 }],
        ["M8", { w: 15, d: 13, h: 6.5, bore: 8, pitch: 1.25, clearance: 0.25 }],
        ["M10", { w: 19.6, d: 17, h: 8, bore: 10, pitch: 1.5, clearance: 0.25 }],
        ["M12", { w: 21.9, d: 19, h: 10, bore: 12, pitch: 1.75, clearance: 0.25 }],
      ] as const) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.onclick = () => edit(() => Object.assign(o, spec));
        nutPresets.append(b);
      }
      editor.append(nutPresets);
    }
    if (o.kind === "Bolt") {
      fields(
        "ISO metric thread · mm",
        ["shaft", "pitch", "headH"],
        ["Shaft Ø", "Pitch", "Head H"],
      );
      const boltPresets = document.createElement("div");
      boltPresets.className = "preset-row";
      for (const [label, spec] of [
        ["M6", { w: 11.5, d: 10, h: 20, shaft: 6, pitch: 1, headH: 4 }],
        ["M8", { w: 15, d: 13, h: 25, shaft: 8, pitch: 1.25, headH: 5.3 }],
        ["M10", { w: 19.6, d: 17, h: 30, shaft: 10, pitch: 1.5, headH: 6.4 }],
        ["M12", { w: 21.9, d: 19, h: 35, shaft: 12, pitch: 1.75, headH: 7.5 }],
      ] as const) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.onclick = () => edit(() => Object.assign(o, spec));
        boltPresets.append(b);
      }
      editor.append(boltPresets);
    }
    if (o.kind === "Bracket")
      fields("Profile & edge · mm", ["wall", "bevel"], ["Wall", "Bevel"]);
    if (["Plate", "Bushing", "Flange", "Gear", "HexNut"].includes(o.kind)) {
      fields("Fit tolerance · mm", ["holeTol"], ["Hole tol"]);
      const fitPresets = document.createElement("div");
      fitPresets.className = "preset-row";
      for (const [label, tol] of [
        ["Exact", 0],
        ["Press +0.1", 0.1],
        ["Slip +0.25", 0.25],
        ["Loose +0.4", 0.4],
      ] as const) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.onclick = () => {
          const test = structuredClone(project);
          if (tol === 0) delete test.parts[selected].holeTol;
          else test.parts[selected].holeTol = tol;
          if (!valid(test)) {
            $("fieldError").textContent = explainInvalid(o, "holeTol", tol);
            return;
          }
          $("fieldError").textContent = "";
          edit(() => {
            if (tol === 0) delete o.holeTol;
            else o.holeTol = tol;
          });
        };
        fitPresets.append(b);
      }
      editor.append(fitPresets);
    }
    fields("Position · mm", ["x", "y", "z"], ["X", "Y", "Base Z"]);
    fields(
      "Rotation · degrees",
      ["rx", "ry", "angle"],
      ["Rot X", "Rot Y", "Z axis"],
    );
    if (o.kind === "Vase") fields("Vase twist · degrees", ["twist"], ["Twist"]);
    editor.insertAdjacentHTML(
      "beforeend",
      '<section class="quick-row"><button id="rotX90">+90° X</button><button id="rotY90">+90° Y</button><button id="flip180">Flip 180°</button><button id="autoOrient" title="Pick cardinal orientation with lowest overhangs and best bed contact">Auto-orient</button></section>',
    );
    $("rotX90").onclick = () => edit(() => (o.rx = wrapDeg((o.rx || 0) + 90)));
    $("rotY90").onclick = () => edit(() => (o.ry = wrapDeg((o.ry || 0) + 90)));
    $("flip180").onclick = () =>
      edit(() => (o.rx = wrapDeg((o.rx || 0) + 180)));
    $("autoOrient").onclick = () => {
      const best = bestOrientation(o);
      if (best)
        edit(() => {
          o.rx = best.rx;
          o.ry = best.ry;
          o.z = 0;
        });
    };
    editor.insertAdjacentHTML(
      "beforeend",
      '<hr><section class="actions"><button id="copy">Duplicate</button><button id="center">Center</button><button id="drop">Drop to bed</button><button id="remove">Delete</button></section>',
    );
    $("center").disabled = Math.abs(o.x) < 0.005 && Math.abs(o.y) < 0.005;
    $("center").onclick = () =>
      edit(() => {
        o.x = 0;
        o.y = 0;
      });
    $("drop").disabled = Math.abs(o.z) < 0.0005;
    $("drop").onclick = () => edit(() => (o.z = 0));

    // Collapsible Split / Mirror / Array tools
    editor.insertAdjacentHTML(
      "beforeend",
      '<details class="tool-box" id="transformBox"><summary>Split / Mirror / Array</summary>' +
        '<section><button id="mirX" type="button">Mir X</button><button id="mirY" type="button">Mir Y</button><button id="mirZ" type="button">Mir Z</button></section>' +
        '<section><label>Split offset<input type="number" id="splitOffset" value="0" step="1"/></label><label style="display:flex;align-items:center;gap:4px;padding-top:14px"><input type="checkbox" id="splitPins" checked style="width:auto"/> Pins</label></section>' +
        '<section><button id="splitZ" type="button">Split Z</button><button id="splitX" type="button">Split X</button></section>' +
        '<section><label>Array<select id="arrayMode"><option value="grid">Grid</option><option value="circle">Circle</option></select></label><label>Count<input type="number" id="arrayCount" value="4" min="2" max="12"/></label><label>Gap mm<input type="number" id="arrayGap" value="6" min="1" max="200"/></label></section>' +
        '<button id="arrayBtn" type="button">Create array</button></details>',
    );
    const doMirror = (axis: "x" | "y" | "z") => {
      try {
        if (!kernel)
          throw Error("Geometry engine unavailable. Try again after loading.");
        const res = mirrorSolid(kernel, o, axis);
        edit(() => (project.parts[selected] = res));
      } catch (e) {
        $("fieldError").textContent = e.message || "Could not mirror part.";
      }
    };
    $("mirX").onclick = () => doMirror("x");
    $("mirY").onclick = () => doMirror("y");
    $("mirZ").onclick = () => doMirror("z");
    const doSplit = (axis: "z" | "x") => {
      try {
        if (!kernel)
          throw Error("Geometry engine unavailable. Try again after loading.");
        const off = $("splitOffset").valueAsNumber || 0;
        const pins = $("splitPins").checked;
        const [a, b] = splitSolid(kernel, o, axis, off, pins);
        edit(() => {
          project.parts.splice(selected, 1, a, b);
          selected = Math.min(selected, project.parts.length - 1);
        });
      } catch (e) {
        $("fieldError").textContent = e.message || "Could not split part.";
      }
    };
    $("splitZ").onclick = () => doSplit("z");
    $("splitX").onclick = () => doSplit("x");
    $("arrayBtn").onclick = () => {
      const mode = $("arrayMode").value;
      const count = Math.max(
        2,
        Math.min(12, Math.round($("arrayCount").valueAsNumber || 4)),
      );
      const gap = Math.max(1, $("arrayGap").valueAsNumber || 6);
      if (project.parts.length + count - 1 > 50)
        return ($("fieldError").textContent =
          "Array would exceed 50 parts per plate.");
      const [hx, hy] = halfExtent(o);
      edit(() => {
        if (mode === "grid") {
          const cols = Math.ceil(Math.sqrt(count));
          const sx = hx * 2 + gap;
          const sy = hy * 2 + gap;
          for (let k = 1; k < count; k++) {
            const c = k % cols;
            const r = Math.floor(k / cols);
            const dup = structuredClone(o);
            dup.x = round2(Math.max(-1000, Math.min(1000, o.x + c * sx)));
            dup.y = round2(Math.max(-1000, Math.min(1000, o.y + r * sy)));
            project.parts.push(dup);
          }
        } else {
          const radius = Math.max(
            hx + hy + gap,
            ((Math.max(hx, hy) * 2 + gap) * count) / (2 * Math.PI),
          );
          const cx = o.x;
          const cy = o.y;
          o.x = round2(Math.max(-1000, Math.min(1000, cx + radius)));
          o.y = round2(cy);
          for (let k = 1; k < count; k++) {
            const ang = (k * 2 * Math.PI) / count;
            const dup = structuredClone(o);
            dup.x = round2(
              Math.max(-1000, Math.min(1000, cx + Math.cos(ang) * radius)),
            );
            dup.y = round2(
              Math.max(-1000, Math.min(1000, cy + Math.sin(ang) * radius)),
            );
            dup.angle = wrapDeg((o.angle || 0) + (ang * 180) / Math.PI);
            project.parts.push(dup);
          }
        }
      });
    };

    // Collapsible Hollow & drain tool
    editor.insertAdjacentHTML(
      "beforeend",
      '<details class="tool-box" id="hollowBox"><summary>Hollow &amp; drain</summary><section><label>Wall (mm)<input type="number" id="hollowWall" value="2" step="0.2" min="0.8" max="20"/></label><label>Drain Ø (mm)<input type="number" id="drainDia" value="4" step="0.5" min="0" max="30"/></label></section><button id="hollowBtn">Hollow part</button></details>',
    );
    $("hollowBtn").onclick = () => {
      try {
        if (!kernel)
          throw Error("Geometry engine unavailable. Try again after loading.");
        const wallMm = $("hollowWall").valueAsNumber;
        const drainMm = $("drainDia").valueAsNumber;
        const res = hollow(kernel, o, wallMm, drainMm);
        edit(() => (project.parts[selected] = res));
      } catch (e) {
        $("fieldError").textContent = e.message || "Could not hollow part.";
      }
    };

    // AMS Filament Slot selector
    editor.insertAdjacentHTML("beforeend", "<h3>AMS slot</h3>");
    const amsBar = document.createElement("div");
    amsBar.className = "ams-slots-bar";
    const amsSlots = getAmsSlots();
    const curSlot = o.extruder || 1;
    amsSlots.forEach((slot: any, idx: number) => {
      const sNum = idx + 1;
      const b = document.createElement("button");
      b.type = "button";
      b.className = curSlot === sNum ? "active" : "";
      const dot = document.createElement("i");
      dot.style.background = slot.color;
      b.append(dot, String(sNum));
      b.title = `Assign filament slot ${sNum} (${slot.material})`;
      b.onclick = () =>
        edit(() => {
          if (sNum === 1) delete o.extruder;
          else o.extruder = sNum;
          o.color = slot.color;
        });
      amsBar.append(b);
    });
    editor.append(amsBar);

    // 3D Surface & Edges (Fillet, Chamfer, Loop Subdivision, Taubin Smooth)
    editor.insertAdjacentHTML(
      "beforeend",
      '<h3>3D surface &amp; edges</h3><div class="surface-row">' +
        '<button type="button" id="edgeFilletBtn">Fillet</button>' +
        '<button type="button" id="edgeChamferBtn">Chamfer</button>' +
        '<button type="button" id="subdivBtn">Subdivide</button>' +
        '<button type="button" id="smoothBtn">Smooth</button></div>',
    );
    $("edgeFilletBtn").onclick = () => {
      try {
        if (!kernel) throw Error("Geometry engine unavailable.");
        const res = bevelEdgesSolid(kernel, o, 1.5, "fillet");
        edit(() => (project.parts[selected] = res));
      } catch (e) {
        $("fieldError").textContent = e.message || "Could not fillet edges.";
      }
    };
    $("edgeChamferBtn").onclick = () => {
      try {
        if (!kernel) throw Error("Geometry engine unavailable.");
        const res = bevelEdgesSolid(kernel, o, 1.5, "chamfer");
        edit(() => (project.parts[selected] = res));
      } catch (e) {
        $("fieldError").textContent = e.message || "Could not chamfer edges.";
      }
    };
    $("subdivBtn").onclick = () => {
      try {
        const res = subdivideSolid(o, 1);
        edit(() => (project.parts[selected] = res));
      } catch (e) {
        $("fieldError").textContent = e.message || "Could not subdivide mesh.";
      }
    };
    $("smoothBtn").onclick = () => {
      try {
        const res = smoothSolid(o, 3);
        edit(() => (project.parts[selected] = res));
      } catch (e) {
        $("fieldError").textContent = e.message || "Could not smooth mesh.";
      }
    };

    // Assembly Mates when 2+ parts exist
    if (project.parts.length >= 2) {
      editor.insertAdjacentHTML(
        "beforeend",
        '<h3>Assembly mate</h3><div class="mate-inputs">' +
          '<label>Target<select id="mateTarget"></select></label>' +
          '<label>Clear mm<input type="number" id="mateClear" value="0" step="0.1" min="-50" max="100"/></label></div>' +
          '<div class="mate-btns">' +
          '<button type="button" id="mateConcBtn">Concentric</button>' +
          '<button type="button" id="mateStackBtn">Stack</button>' +
          '<button type="button" id="mateFlushXBtn">Flush X</button>' +
          '<button type="button" id="mateGearBtn">Gear Mesh</button></div>',
      );
      const tSel = $("mateTarget");
      project.parts.forEach((p: any, i: number) => {
        if (i === selected) return;
        const opt = document.createElement("option");
        opt.value = String(i);
        opt.textContent = displayName(p, i);
        tSel.append(opt);
      });
      const runMate = (mode: string) => {
        try {
          const tIdx = Number(tSel.value);
          const target = project.parts[tIdx];
          if (!target) return;
          const clr = $("mateClear").valueAsNumber || 0;
          const patch = mateParts(o, target, mode, clr);
          $("fieldError").textContent = "";
          edit(() => Object.assign(o, patch));
        } catch (e) {
          $("fieldError").textContent = e.message || "Could not mate parts.";
        }
      };
      $("mateConcBtn").onclick = () => runMate("concentric");
      $("mateStackBtn").onclick = () => runMate("stackTop");
      $("mateFlushXBtn").onclick = () => runMate("flushX");
      $("mateGearBtn").onclick = () => runMate("gearMesh");
    }

    // Parametric Feature History (CAD recipe)
    if (o.cadRecipe) {
      const r = o.cadRecipe;
      const box = document.createElement("div");
      box.className = "feat-tree";
      const labelMap: Record<string, string> = {
        sketch: `Sketch (${r.mode === "revolve" ? "Revolve" : "Extrude"} · ${r.points?.length || 0} pts${r.constraints?.length ? ` · ${r.constraints.length} constraints` : ""})`,
        loft: `Loft (${r.bottomShape} → ${r.topShape}, ${r.heightMm} mm)`,
        pipe: `Pipe Sweep (${r.pathPreset}, Ø${r.outerDia} mm)`,
        wrap: `Cyl Wrap ("${r.text}", ${r.effect})`,
        sculpt: `Sculpt Mesh (${r.op || r.base || "clay"})`,
      };
      const title = document.createElement("div");
      title.textContent = labelMap[r.type] || `Feature: ${r.type}`;
      box.append(title);
      if (["sketch", "loft", "pipe", "wrap"].includes(r.type)) {
        const eb = document.createElement("button");
        eb.type = "button";
        eb.id = "editFeatureBtn";
        eb.textContent = "Edit Feature";
        eb.onclick = () => {
          editingFeatureIndex = selected;
          if (r.type === "sketch") {
            skPoints = (r.points || []).map((p: any) => [p[0], p[1], p[2] || 0]);
            skConstraints = structuredClone(r.constraints || []);
            $("skMode").value = r.mode || "extrude";
            $("skHeight").value = String(r.heightMm ?? 12);
            $("skTwist").value = String(r.twistDeg ?? 0);
            $("skScaleTop").value = String(r.scaleTop ?? 1);
            $("skRevDeg").value = String(r.revolveDeg ?? 360);
            $("skRevSeg").value = String(r.segments ?? 48);
            sketchDialog.showModal();
            syncSketchModeUI();
          } else if (r.type === "loft") {
            $("lfBotShape").value = r.bottomShape;
            $("lfBotW").value = String(r.bottomW);
            $("lfBotD").value = String(r.bottomD);
            $("lfTopShape").value = r.topShape;
            $("lfTopW").value = String(r.topW);
            $("lfTopD").value = String(r.topD);
            $("lfHeight").value = String(r.heightMm);
            $("lfTwist").value = String(r.twistDeg || 0);
            $("lfWall").value = String(r.wallMm || 0);
            loftDialog.showModal();
          } else if (r.type === "pipe") {
            $("ppPreset").value = r.pathPreset;
            $("ppProfile").value = r.profile;
            $("ppDia").value = String(r.outerDia);
            $("ppWall").value = String(r.wallMm || 0);
            $("ppRadius").value = String(r.radiusMm);
            $("ppLength").value = String(r.lengthMm);
            pipeDialog.showModal();
          } else if (r.type === "wrap") {
            $("wrMode").value = "text";
            $("wrEffect").value = r.effect;
            $("wrDia").value = String(r.cylDia);
            $("wrHeight").value = String(r.cylHeight);
            $("wrWall").value = String(r.wallMm || 0);
            $("wrDepth").value = String(r.depthMm);
            $("wrText").value = r.text || "";
            $("wrFont").value = typeof r.font === "string" ? r.font : "sans";
            $("wrFontSize").value = String(r.fontSize || 12);
            $("wrBase").checked = r.includeBase !== false;
            syncWrapModeUI();
            wrapDialog.showModal();
          }
        };
        box.append(eb);
      }
      editor.insertAdjacentHTML("beforeend", "<h3>Feature history</h3>");
      editor.append(box);
    }

    // Collapsible non-destructive Boolean history when present
    if (o.recipe) {
      const describeRecipe = (rec: any, depth = 0): string => {
        if (!rec || depth > 3) return "";
        const nm = (p: any) => (p?.name || p?.kind || "Part");
        return `${rec.op.toUpperCase()}(${nm(rec.left)}, ${nm(rec.right)})`;
      };
      editor.insertAdjacentHTML(
        "beforeend",
        '<details class="tool-box" id="historyBox"><summary>Boolean history</summary>' +
          '<div class="feat-tree"><small id="recipeDesc"></small></div>' +
          '<select id="recipeOp" aria-label="Recipe operation"><option value="add">Union</option><option value="subtract">Subtract tool</option><option value="intersect">Intersection</option></select>' +
          '<section><label>ΔX<input type="number" id="recDx" value="0" step="1"/></label><label>ΔY<input type="number" id="recDy" value="0" step="1"/></label><label>ΔZ<input type="number" id="recDz" value="0" step="1"/></label></section>' +
          '<button id="recomputeBtn">Recompute</button><button id="unpackBtn">Unpack operands</button></details>',
      );
      $("recipeDesc").textContent = describeRecipe(o.recipe);
      $("recipeOp").value = o.recipe.op;
      $("recomputeBtn").onclick = () => {
        try {
          if (!kernel)
            throw Error("Geometry engine unavailable. Try again after loading.");
          const updated = recombine(kernel, o, {
            op: $("recipeOp").value,
            dx: $("recDx").valueAsNumber || 0,
            dy: $("recDy").valueAsNumber || 0,
            dz: $("recDz").valueAsNumber || 0,
          });
          edit(() => (project.parts[selected] = updated));
        } catch (e) {
          $("fieldError").textContent =
            e.message || "Could not recompute Boolean.";
        }
      };
      $("unpackBtn").onclick = () => {
        edit(() => {
          const left = structuredClone(o.recipe.left);
          const right = structuredClone(o.recipe.right);
          project.parts.splice(selected, 1, left, right);
        });
      };
    }

    if (project.parts.length > 1) {
      editor.insertAdjacentHTML(
        "beforeend",
        '<h3>Boolean • selected first</h3><select aria-label="Operation" id="op"><option value="add">Union</option><option value="subtract">Subtract tool</option><option value="intersect">Intersection</option></select><select id="tool" aria-label="Tool body"></select><button id="apply">Combine bodies</button>',
      );
      project.parts.forEach((p, i) => {
        if (i !== selected)
          $("tool").add(new Option(displayName(p, i), String(i)));
      });
      $("tool").onchange = updateToolHighlight;
      updateToolHighlight();
      $("apply").onclick = () => {
        try {
          if (!kernel)
            throw Error(
              "Geometry engine unavailable. Try again after loading.",
            );
          const j = Number($("tool").value);
          const result = combine(kernel, o, project.parts[j], $("op").value);
          edit(() => {
            project.parts[selected] = result;
            project.parts.splice(j, 1);
            if (j < selected) selected--;
          });
        } catch (e) {
          $("fieldError").textContent =
            e.message || "Check the geometry and overlap.";
        }
      };
    }
    $("copy").onclick = () => add(structuredClone(o));
    $("remove").onclick = () => edit(() => project.parts.splice(selected, 1));
  }
  for (const id of openDetails) {
    const d = $(id);
    if (d && d.tagName === "DETAILS") d.open = true;
  }
  if (editorAside) editorAside.scrollTop = savedScroll;
  if (activeField) {
    const restore =
      editor.querySelector(`[data-field="${activeField}"]`) || $(activeField);
    if (restore && !restore.disabled) restore.focus({ preventScroll: true });
  }
}

function updateSelectionVisuals() {
  selected = Math.max(0, Math.min(selected, project.parts.length - 1));
  const bed = beds[project.bed],
    [w, d, h] = bed;
  toolHighlight = null;
  clear(overlay);
  const partBtns = $("parts").children;
  objects.children.forEach((item: any, i) => {
    const box = new Box3().setFromObject(item, true);
    const outOfBounds =
      box.min.x < -w / 2 - 0.001 ||
      box.max.x > w / 2 + 0.001 ||
      box.min.y < -d / 2 - 0.001 ||
      box.max.y > d / 2 + 0.001 ||
      box.min.z < -0.001 ||
      box.max.z > h + 0.001;
    item.material.emissive.set(i === selected ? 0x163330 : 0x000000);
    if (i === selected) {
      overlay.add(new BoxHelper(item, outOfBounds ? 0xff6b6b : 0x5ee0c5));
    } else if (outOfBounds) {
      overlay.add(new BoxHelper(item, 0xff6b6b));
    }
    if (partBtns[i]) partBtns[i].className = i === selected ? "active" : "";
  });
  syncGizmo();
  buildEditor();
  draw();
}

function refresh() {
  selected = Math.max(0, Math.min(selected, project.parts.length - 1));
  syncProjectMeta();
  renderPlateTabs();
  gizmo.detach();
  toolHighlight = null;
  clear(objects);
  clear(overlay);
  const bed = beds[project.bed],
    [w, d, h, type] = bed;
  const bedKey = [project.bed, w, d, h].join("|");
  if (bedKey !== lastBedKey) {
    buildPlateCage(w, d, h);
    lastBedKey = bedKey;
  }
  $("parts").replaceChildren();
  project.parts.forEach((o, i) => {
    const item = mesh(o);
    objects.add(item);
    const box = new Box3().setFromObject(item, true);
    const outOfBounds =
      box.min.x < -w / 2 - 0.001 ||
      box.max.x > w / 2 + 0.001 ||
      box.min.y < -d / 2 - 0.001 ||
      box.max.y > d / 2 + 0.001 ||
      box.min.z < -0.001 ||
      box.max.z > h + 0.001;
    if (i === selected) {
      item.material.emissive.set(0x163330);
      overlay.add(new BoxHelper(item, outOfBounds ? 0xff6b6b : 0x5ee0c5));
    } else if (outOfBounds) {
      overlay.add(new BoxHelper(item, 0xff6b6b));
    }
    const b = document.createElement("button");
    const swatch = document.createElement("i");
    swatch.style.background = o.color;
    b.append(swatch, displayName(o, i));
    b.className = i === selected ? "active" : "";
    b.onclick = () => {
      if (selected === i) return;
      selected = i;
      updateSelectionVisuals();
    };
    $("parts").append(b);
  });
  syncGizmo();
  $("count").textContent = project.parts.length;
  $("printer").value = project.bed;
  const shrinkVal = Number(project.shrinkage) || 0;
  $("shrinkage").value = String(shrinkVal);
  const presetMatch = Array.from(
    ($("shrinkPreset") as HTMLSelectElement).options,
  ).find((opt) => Number(opt.value) === shrinkVal);
  $("shrinkPreset").value = presetMatch ? presetMatch.value : "0";
  $("size").textContent = type + "   •   " + [w, d, h].join(" × ") + " mm";
  const status = check(objects.children, bed);
  $("status").textContent = "●　" + status;
  $("status").style.color =
    status === "Within build volume" ? "#65e2bf" : "#ffc573";
  const exportBlocked =
    !objects.children.length || status === "Outside build volume";
  $("exportBtn").disabled = exportBlocked;
  $("exportBtn").title = exportBlocked ? status : "";
  $("exportStep").disabled = exportBlocked;
  $("exportStep").title = exportBlocked ? status : "";
  $("export3mf").disabled = exportBlocked;
  $("export3mf").title = exportBlocked ? status : "";
  const sliceBlocked = status !== "Within build volume";
  $("slice").disabled = sliceBlocked;
  $("slice").title = sliceBlocked
    ? status + " — resolve before slicing"
    : "";
  $("arrange").disabled = project.parts.length < 2;
  $("undo").disabled = !past.length;
  $("redo").disabled = !future.length;
  buildEditor();
  if (sculptActive) attachLiveSculptGeometry();
  draw();
  const snap = snapshot();
  idbSet({ snap, ts: Date.now() });
  try {
    if (snap.length < 3_500_000) localStorage.setItem(RECOVERY_KEY, snap);
    else localStorage.removeItem(RECOVERY_KEY);
  } catch {
    $("status").textContent += " · IndexedDB autosave active";
  }
}

// Interactive 3D Sculpt Mode (indexed live mesh + real-time brushes + Undo/Redo)
let sculptActive = false;
let sculptBrush = "clay";
let sculptPos: Float32Array | null = null;
let sculptIdx: Uint32Array | null = null;
let sculptNbrs: Uint32Array[] | null = null;
let sculptGeom: BufferGeometry | null = null;
let sculptDragging = false;
let sculptDirty = false;
let sculptPrevHit: Vector3 | null = null;
const sculptCursor = new Mesh(
  new RingGeometry(0.85, 1.0, 32),
  new MeshBasicMaterial({
    color: 0x54dfc2,
    side: DoubleSide,
    depthTest: false,
    transparent: true,
    opacity: 0.85,
  }),
);
sculptCursor.visible = false;
sculptCursor.renderOrder = 20;
scene.add(sculptCursor);

function attachLiveSculptGeometry() {
  const o = project.parts[selected];
  const m = objects.children[selected] as Mesh | undefined;
  if (!o || !m || o.kind !== "Solid") return false;
  const { vertices, faces } = unpackMesh(o);
  const rawBox = new Box3().setFromArray(vertices);
  const rawSize = rawBox.getSize(new Vector3());
  const rawCenter = rawBox.getCenter(new Vector3());
  const sx = rawSize.x > 1e-6 ? o.w / rawSize.x : 1;
  const sy = rawSize.y > 1e-6 ? o.d / rawSize.y : 1;
  const sz = rawSize.z > 1e-6 ? o.h / rawSize.z : 1;
  sculptPos = new Float32Array(vertices.length);
  for (let i = 0; i < vertices.length; i += 3) {
    sculptPos[i] = (vertices[i] - rawCenter.x) * sx;
    sculptPos[i + 1] = (vertices[i + 1] - rawCenter.y) * sy;
    sculptPos[i + 2] = (vertices[i + 2] - rawCenter.z) * sz;
  }
  sculptIdx = new Uint32Array(faces);
  sculptNbrs = buildVertexNeighbors(sculptPos.length / 3, sculptIdx);
  sculptGeom = new BufferGeometry();
  sculptGeom.setAttribute("position", new Float32BufferAttribute(sculptPos, 3));
  sculptGeom.setIndex(new BufferAttribute(sculptIdx, 1));
  sculptGeom.computeVertexNormals();
  sculptGeom.computeBoundingSphere();
  m.geometry.dispose();
  m.geometry = sculptGeom;
  return true;
}

function enterSculptMode() {
  const o = project.parts[selected];
  if (!o) {
    setGizmoMode("select");
    return;
  }
  sculptActive = true;
  $("sculptBar").hidden = false;
  if (o.kind !== "Solid") {
    if (!kernel) {
      alert("Geometry engine still loading. Try again in a moment.");
      setGizmoMode("select");
      return;
    }
    try {
      const remeshed = remeshForSculpt(kernel, o, 2500);
      edit(() => (project.parts[selected] = remeshed));
    } catch (e) {
      alert(e.message || "Could not prepare mesh for sculpting.");
      setGizmoMode("select");
      return;
    }
  } else {
    const triCount = unpackMesh(o).faces.length / 3;
    if (triCount < 1500 && kernel) {
      try {
        const remeshed = remeshForSculpt(kernel, o, 2500);
        edit(() => (project.parts[selected] = remeshed));
      } catch {}
    }
  }
  attachLiveSculptGeometry();
  draw();
}

function exitSculptMode() {
  sculptActive = false;
  sculptDragging = false;
  sculptDirty = false;
  sculptPrevHit = null;
  sculptCursor.visible = false;
  control.enabled = true;
  $("sculptBar").hidden = true;
  sculptPos = null;
  sculptIdx = null;
  sculptNbrs = null;
  sculptGeom = null;
  refresh();
}

document.querySelectorAll("#sculptBar .sculpt-brushes button").forEach((btn) => {
  (btn as HTMLButtonElement).onclick = () => {
    sculptBrush = (btn as HTMLElement).dataset.brush || "clay";
    document
      .querySelectorAll("#sculptBar .sculpt-brushes button")
      .forEach((b) => b.classList.toggle("active", b === btn));
  };
});
$("scDone").onclick = () => setGizmoMode("select");
$("scSubdiv").onclick = () => {
  const o = project.parts[selected];
  if (!o) return;
  try {
    const res = subdivideSolid(o, 1);
    edit(() => (project.parts[selected] = res));
    if (sculptActive) attachLiveSculptGeometry();
    draw();
  } catch (e) {
    alert(e.message || "Could not subdivide mesh.");
  }
};
$("scSmoothAll").onclick = () => {
  const o = project.parts[selected];
  if (!o) return;
  try {
    const res = smoothSolid(o, 3);
    edit(() => (project.parts[selected] = res));
    if (sculptActive) attachLiveSculptGeometry();
    draw();
  } catch (e) {
    alert(e.message || "Could not smooth mesh.");
  }
};

function sculptRaycast(e: PointerEvent) {
  const m = objects.children[selected] as Mesh | undefined;
  if (!m) return null;
  const rect = renderer.domElement.getBoundingClientRect();
  const ray = new Raycaster();
  ray.setFromCamera(
    new Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((e.clientY - rect.top) / rect.height) * 2,
    ),
    camera,
  );
  const hits = ray.intersectObject(m, false);
  return hits[0] || null;
}

function updateSculptCursor(hit: Intersection | null) {
  if (!hit || !hit.face) {
    sculptCursor.visible = false;
    return;
  }
  const rad = Number($("scRadius").value) || 10;
  const nWorld = hit.face.normal
    .clone()
    .transformDirection(hit.object.matrixWorld)
    .normalize();
  sculptCursor.visible = true;
  sculptCursor.position.copy(hit.point).addScaledVector(nWorld, 0.25);
  sculptCursor.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), nWorld);
  sculptCursor.scale.set(rad, rad, rad);
}

function applyLiveStroke(hit: Intersection, dragWorldDelta: Vector3 | null) {
  if (!sculptPos || !sculptIdx || !sculptGeom || !hit.face) return;
  const m = hit.object as Mesh;
  m.updateMatrixWorld(true);
  const invMat = m.matrixWorld.clone().invert();
  const localHit = hit.point.clone().applyMatrix4(invMat);
  const localNormal = hit.face.normal.clone().normalize();
  let localDelta: { x: number; y: number; z: number } | null = null;
  if (dragWorldDelta) {
    const rotInv = new Matrix3().setFromMatrix4(invMat);
    const ld = dragWorldDelta.clone().applyMatrix3(rotInv);
    localDelta = { x: ld.x, y: ld.y, z: ld.z };
  }
  const { modifiedCount } = applySculptBrush(sculptPos, sculptIdx, localHit, localNormal, {
    brush: sculptBrush,
    radius: Number($("scRadius").value) || 10,
    strength: Number($("scStrength").value) || 0.5,
    symmetryX: $("scSymX").checked,
    dragDelta: localDelta,
    neighbors: sculptNbrs,
  });
  if (modifiedCount > 0) {
    sculptDirty = true;
    (sculptGeom.attributes.position as BufferAttribute).needsUpdate = true;
    sculptGeom.computeVertexNormals();
    sculptGeom.computeBoundingSphere();
    draw();
  }
}

let down = [0, 0];
renderer.domElement.onpointerdown = (e) => {
  down = [e.clientX, e.clientY];
  if (sculptActive && e.button === 0) {
    const hit = sculptRaycast(e);
    if (hit) {
      sculptDragging = true;
      sculptDirty = false;
      sculptPrevHit = hit.point.clone();
      control.enabled = false;
      renderer.domElement.setPointerCapture(e.pointerId);
      updateSculptCursor(hit);
      if (sculptBrush !== "grab") applyLiveStroke(hit, null);
    }
  }
};
renderer.domElement.onpointermove = (e) => {
  if (!sculptActive) return;
  const hit = sculptRaycast(e);
  updateSculptCursor(hit);
  if (sculptDragging && hit) {
    const delta = sculptPrevHit ? hit.point.clone().sub(sculptPrevHit) : null;
    applyLiveStroke(hit, delta);
    sculptPrevHit = hit.point.clone();
  } else {
    draw();
  }
};
renderer.domElement.onpointerup = () => {
  if (!sculptActive || !sculptDragging) return;
  sculptDragging = false;
  sculptPrevHit = null;
  control.enabled = true;
  if (sculptDirty && sculptPos && sculptIdx) {
    const o = project.parts[selected];
    const packed = packSculptedGeometry(o, sculptPos, sculptIdx);
    sculptDirty = false;
    edit(() => (project.parts[selected] = packed));
    attachLiveSculptGeometry();
    draw();
  }
};
renderer.domElement.onclick = (e) => {
  if (sculptActive || suppressClick || gizmo.dragging) return;
  if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
  const ray = new Raycaster();
  ray.setFromCamera(
    new Vector2(
      (e.offsetX / main.clientWidth) * 2 - 1,
      1 - (e.offsetY / main.clientHeight) * 2,
    ),
    camera,
  );
  const hit = ray.intersectObjects(objects.children)[0];
  if (!hit) return;
  if (gizmoMode === "layflat" && hit.face) {
    const idx = objects.children.indexOf(hit.object);
    const o = project.parts[idx];
    if (!o) return;
    const n = hit.face.normal
      .clone()
      .transformDirection(hit.object.matrixWorld)
      .normalize();
    const qAlign = new Quaternion().setFromUnitVectors(
      n,
      new Vector3(0, 0, -1),
    );
    const qFinal = qAlign.multiply(hit.object.quaternion.clone());
    const euler = new Euler().setFromQuaternion(qFinal, "XYZ");
    selected = idx;
    edit(() => {
      o.rx = wrapDeg((euler.x * 180) / Math.PI);
      o.ry = wrapDeg((euler.y * 180) / Math.PI);
      o.angle = wrapDeg((euler.z * 180) / Math.PI);
      o.z = 0;
    });
    setGizmoMode("select");
    return;
  }
  if (gizmoMode === "measure") {
    const pt = hit.point.clone();
    if (measurePts.length >= 2) {
      measurePts = [pt];
      clear(measureGroup);
    } else {
      measurePts.push(pt);
    }
    const dot = new Mesh(
      new SphereGeometry(1.1, 14, 10),
      new MeshBasicMaterial({ color: 0x5ee0c5, depthTest: false }),
    );
    dot.position.copy(pt);
    dot.renderOrder = 999;
    measureGroup.add(dot);
    if (measurePts.length === 2) {
      const [a, b] = measurePts;
      const geo = new BufferGeometry().setFromPoints([a, b]);
      const line = new Line(
        geo,
        new LineBasicMaterial({ color: 0x5ee0c5, depthTest: false }),
      );
      line.renderOrder = 998;
      measureGroup.add(line);
      const dist = a.distanceTo(b);
      const dx = Math.abs(b.x - a.x);
      const dy = Math.abs(b.y - a.y);
      const dz = Math.abs(b.z - a.z);
      $("measurePill").textContent =
        `Distance: ${dist.toFixed(2)} mm (ΔX ${dx.toFixed(1)}, ΔY ${dy.toFixed(1)}, ΔZ ${dz.toFixed(1)})`;
    } else {
      $("measurePill").textContent = "Point 1 set — click second point";
    }
    $("measurePill").hidden = false;
    draw();
    return;
  }
  const idx = objects.children.indexOf(hit.object);
  if (idx >= 0 && idx !== selected) {
    selected = idx;
    updateSelectionVisuals();
  }
};
function download(ext, data) {
  const a = document.createElement("a");
  a.download = projectName + "." + ext;
  a.href = URL.createObjectURL(
    new Blob([data], { type: "application/octet-stream" }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function handleProjectFile(f: File) {
  try {
    if (f.size > 32000000) throw Error();
    const data = JSON.parse(await f.text());
    if (!valid(data)) throw Error();
    projectName = f.name.replace(/\.omega3d$/i, "") || "Plate";
    edit(() => {
      loadProjectState(data);
      selected = 0;
    });
    view();
  } catch {
    alert("Invalid or unsupported Omega 3D project.");
  }
}
async function handleMeshFile(f: File) {
  try {
    if (f.size > 40000000)
      throw Error("File exceeds the 40 MB import limit.");
    const parts = importMesh(f.name, await f.arrayBuffer());
    for (const p of parts) add(p);
    view(undefined, true);
  } catch (e) {
    alert(e.message || "Could not import 3D mesh file.");
  }
}
$("fresh").onclick = () => {
  projectName = "Plate";
  clearMeasure();
  edit(() => (project.parts = []));
  view();
};
$("save").onclick = () => download("omega3d", snapshot());
$("open").onclick = () => $("file").click();
$("file").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (f) await handleProjectFile(f);
};
$("importBtn").onclick = () => $("importFile").click();
$("importFile").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (f) await handleMeshFile(f);
};

// Drag-and-drop import for .stl, .obj, .3mf, .svg, and .omega3d
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  if (!e.dataTransfer?.types?.includes("Files")) return;
  e.preventDefault();
  dragDepth++;
  $("dropOverlay").hidden = false;
});
window.addEventListener("dragover", (e) => {
  if (!e.dataTransfer?.types?.includes("Files")) return;
  e.preventDefault();
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) $("dropOverlay").hidden = true;
});
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  dragDepth = 0;
  $("dropOverlay").hidden = true;
  const files = Array.from(e.dataTransfer?.files || []);
  for (const f of files) {
    if (/\.omega3d$/i.test(f.name)) await handleProjectFile(f);
    else if (/\.(stl|obj|3mf|svg|step|stp)$/i.test(f.name))
      await handleMeshFile(f);
    else if (/\.(png|jpe?g|webp)$/i.test(f.name)) await loadReliefImage(f);
    else
      alert(
        "Unsupported file: " +
          f.name +
          ". Use .stl, .obj, .3mf, .svg, .step/.stp, .png/.jpg/.webp or .omega3d.",
      );
  }
});

$("exportStep").onclick = () => {
  try {
    const status = check(objects.children, beds[project.bed]);
    if (
      status !== "Within build volume" &&
      !confirm(status + ". Export STEP anyway?")
    )
      return;
    download("step", exportSTEP(project, objects.children));
  } catch (e) {
    alert(e.message || "Could not export STEP.");
  }
};
$("exportBtn").onclick = () => {
  const status = check(objects.children, beds[project.bed]);
  if (
    status !== "Within build volume" &&
    !confirm(status + ". Export separate shells anyway?")
  )
    return;
  const k = 1 + (Number(project.shrinkage) || 0) / 100;
  let stl;
  if (k !== 1) {
    objects.scale.set(k, k, 1);
    objects.updateMatrixWorld(true);
    try {
      stl = new STLExporter().parse(objects, { binary: true });
    } finally {
      objects.scale.set(1, 1, 1);
      objects.updateMatrixWorld(true);
    }
  } else {
    stl = new STLExporter().parse(objects, { binary: true });
  }
  download("stl", stl);
};
$("export3mf").onclick = () => {
  try {
    const status = check(objects.children, beds[project.bed]);
    if (
      status !== "Within build volume" &&
      !confirm(status + ". Export 3MF anyway?")
    )
      return;
    const printMeta = {
      Printer: project.bed,
      Material: $("material")?.value || "PLA",
      LayerHeightMm: $("height")?.value || "",
      InfillPercent: $("infill")?.value || "",
      Walls: $("walls")?.value || "",
      Adhesion: $("adhesion")?.value || "",
    };
    download("3mf", export3MF(project, objects.children, printMeta));
  } catch (e) {
    alert(e.message || "Could not export 3MF.");
  }
};

refresh();
view();

window.addEventListener("keydown", (e) => {
  if (e.key === "Shift") shiftHeld = true;
  const dialogOpen =
    $("slicing").open ||
    textDialog.open ||
    reliefDialog.open ||
    sketchDialog.open ||
    loftDialog.open ||
    pipeDialog.open ||
    wrapDialog.open ||
    calibDialog.open ||
    amsDialog.open ||
    printerDialog.open;
  const inForm =
    e.target instanceof HTMLInputElement ||
    e.target instanceof HTMLSelectElement ||
    e.target instanceof HTMLTextAreaElement;
  if ($("slicing").open) {
    if (!inForm && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      const s = $("layer");
      const next = Math.max(
        1,
        Math.min(Number(s.max), Number(s.value) + (e.key === "ArrowRight" ? 1 : -1)),
      );
      if (next !== Number(s.value)) {
        s.value = String(next);
        s.dispatchEvent(new Event("input"));
      }
    }
    return;
  }
  if (dialogOpen || inForm) return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (!mod) {
    if (key === "g") return setGizmoMode("translate");
    if (key === "r") return setGizmoMode("rotate");
    if (key === "s") return setGizmoMode("scale");
    if (key === "b") return setGizmoMode("sculpt");
    if (key === "f") return setGizmoMode("layflat");
    if (key === "m") return setGizmoMode("measure");
    if (key === "escape") return setGizmoMode("select");
  }
  const action = mod
    ? key === "z" && e.shiftKey
      ? "redo"
      : { s: "save", o: "open", z: "undo", y: "redo", d: "copy" }[key]
    : e.key === "Delete"
      ? "remove"
      : null;
  if (action) {
    e.preventDefault();
    $(action)?.click();
  }
});
window.addEventListener("keyup", (e) => {
  if (e.key === "Shift") shiftHeld = false;
});
window.addEventListener("blur", () => (shiftHeld = false));

const PREF_IDS = [
  "material",
  "infill",
  "pattern",
  "walls",
  "adhesion",
  "seam",
  "supportStyle",
  "retract",
  "zhop",
  "firmware",
  "elephantFoot",
  "paVal",
  "accelVal",
  "wipeMm",
  "arcFitting",
  "primeTower",
  "cooling",
  "adaptiveLayers",
  "normal",
  "bottom",
  "base",
  "liftMm",
  "liftSpeed",
  "restSec",
  "aa",
];
function loadSlicePrefs() {
  try {
    const prefs = JSON.parse(localStorage.getItem(SLICE_PREFS_KEY) || "null");
    if (!prefs || typeof prefs !== "object") return;
    for (const id of PREF_IDS) {
      if (!(id in prefs)) continue;
      const el = $(id);
      if (!el) continue;
      if (el.type === "checkbox") el.checked = Boolean(prefs[id]);
      else if (el.tagName === "SELECT") {
        if (Array.from(el.options).some((opt: any) => opt.value === String(prefs[id])))
          el.value = String(prefs[id]);
      } else if (Number.isFinite(Number(prefs[id]))) {
        el.value = String(prefs[id]);
      }
    }
  } catch {}
}
function saveSlicePrefs() {
  try {
    const prefs: Record<string, any> = {};
    for (const id of PREF_IDS) {
      const el = $(id);
      if (!el) continue;
      prefs[id] = el.type === "checkbox" ? el.checked : el.value;
    }
    localStorage.setItem(SLICE_PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}

let worker: Worker | null = null,
  reqId = 0,
  lastStep = 0,
  exporting = false;
let tpRenderer: WebGLRenderer | null = null,
  tpScene: Scene | null = null,
  tpCamera: PerspectiveCamera | null = null,
  tpControls: OrbitControls | null = null,
  tpLayersGroup: Group | null = null,
  tpLoaded = false,
  tpRafKey = "";

function disposeToolpath3D() {
  if (tpLayersGroup) {
    for (const g of tpLayersGroup.children) {
      clear(g);
    }
    tpLayersGroup.clear();
  }
  if (tpScene) clear(tpScene);
  tpControls?.dispose();
  tpRenderer?.dispose();
  tpRenderer = null;
  tpScene = null;
  tpCamera = null;
  tpControls = null;
  tpLayersGroup = null;
  tpLoaded = false;
  tpRafKey = "";
  $("preview3d").replaceChildren();
}
function renderToolpath3D() {
  if (tpRenderer && tpScene && tpCamera) tpRenderer.render(tpScene, tpCamera);
}
function ensureToolpath3D(bed) {
  if (tpRenderer) return;
  const host = $("preview3d");
  const w = Math.max(320, host.clientWidth || 720);
  const h = Math.max(300, host.clientHeight || 540);
  tpRenderer = new WebGLRenderer({ antialias: true });
  tpRenderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  tpRenderer.setSize(w, h);
  tpRenderer.setClearColor(0x0d131a, 1);
  host.replaceChildren(tpRenderer.domElement);
  tpScene = new Scene();
  tpCamera = new PerspectiveCamera(40, w / h, 0.5, 5000);
  tpCamera.up.set(0, 0, 1);
  tpCamera.position.set(bed[0] * 0.75, -bed[1] * 1.15, Math.max(bed[0], bed[1]) * 0.7);
  tpControls = new OrbitControls(tpCamera, tpRenderer.domElement);
  tpControls.target.set(0, 0, 20);
  tpControls.addEventListener("change", renderToolpath3D);
  tpControls.update();
  const bedGeo = new BufferGeometry().setFromPoints([
    new Vector3(-bed[0] / 2, -bed[1] / 2, 0),
    new Vector3(bed[0] / 2, -bed[1] / 2, 0),
    new Vector3(bed[0] / 2, bed[1] / 2, 0),
    new Vector3(-bed[0] / 2, bed[1] / 2, 0),
    new Vector3(-bed[0] / 2, -bed[1] / 2, 0),
  ]);
  tpScene.add(new Line(bedGeo, new LineBasicMaterial({ color: 0x4f6073 })));
  tpLayersGroup = new Group();
  tpScene.add(tpLayersGroup);
}
function addPathSegments(group: Group, list, z: number, color: number) {
  if (!list?.length) return;
  const pts: number[] = [];
  for (const path of list) {
    for (let i = 1; i < path.length; i++) {
      pts.push(path[i - 1][0], path[i - 1][1], z, path[i][0], path[i][1], z);
    }
  }
  if (!pts.length) return;
  const geo = new BufferGeometry();
  geo.setAttribute("position", new Float32BufferAttribute(pts, 3));
  group.add(new LineSegments(geo, new LineBasicMaterial({ color })));
}
function populateToolpath3D(layers3d, bed, maxZ) {
  ensureToolpath3D(bed);
  if (!tpLayersGroup) return;
  for (const g of tpLayersGroup.children) clear(g);
  tpLayersGroup.clear();
  for (const layer of layers3d) {
    const g = new Group();
    g.userData.z = layer.z;
    addPathSegments(g, layer.brim, layer.z, 0x3b82f6);
    addPathSegments(g, layer.infill, layer.z, 0x74b9ff);
    addPathSegments(g, layer.bridges, layer.z, 0xf472b6);
    addPathSegments(g, layer.walls, layer.z, 0x54dfc2);
    addPathSegments(g, layer.supports, layer.z, 0xffb458);
    g.visible = layer.z <= maxZ + 0.001;
    tpLayersGroup.add(g);
  }
  if (layers3d.length && tpControls && tpCamera) {
    const topZ = layers3d[layers3d.length - 1].z;
    tpControls.target.set(0, 0, Math.min(40, topZ * 0.45));
    tpControls.update();
  }
  tpLoaded = true;
  renderToolpath3D();
}
function clipToolpath3D(maxZ: number) {
  if (!tpLayersGroup || !tpLoaded) return;
  for (const g of tpLayersGroup.children) {
    g.visible = (g.userData.z ?? 0) <= maxZ + 0.001;
  }
  renderToolpath3D();
}

const dialog = $("slicing");
$("closeSlice").onclick = () => dialog.close();
dialog.onclose = () => {
  worker?.terminate();
  worker = null;
  lastStep = 0;
  exporting = false;
  disposeToolpath3D();
};

$("slice").onclick = () => {
  const bed = beds[project.bed],
    resin = bed[3] === "Resin";
  loadSlicePrefs();
  $("mode").textContent = bed[3] + " layer preview";
  $("machine").textContent = project.bed;
  $("fdm").hidden = resin;
  $("resin").hidden = !resin;
  $("exportGoo").hidden = !resin;
  $("view2d").classList.add("active");
  $("view3d").classList.remove("active");
  $("view3d").hidden = false;
  $("preview").hidden = false;
  $("preview3d").hidden = true;
  $("editSupports").checked = false;
  $("gcodeBox").hidden = resin || !$("showGcode").checked;
  $("height").replaceChildren(
    ...(resin ? [0.05, 0.025, 0.1] : [0.2, 0.1, 0.15, 0.25, 0.3]).map(
      (n) => new Option(String(n)),
    ),
  );
  $("warning").textContent = resin
    ? "Simulation only. Masks and .goo export use preview pixel scaling without full printer validation."
    : "Simulation only. Includes heating, fan, retraction and motion. Unverified firmware. Do not run on hardware.";
  $("generate").textContent = resin
    ? "Export PNG stack"
    : "Export simulation G-code";
  const canvas = $("preview"),
    ctx = canvas.getContext("2d");
  const slider = $("layer");
  const controlIds = [
    "height",
    "material",
    "infill",
    "pattern",
    "walls",
    "adhesion",
    "seam",
    "retract",
    "zhop",
    "cooling",
    "adaptiveLayers",
    "showTravel",
    "showGcode",
    "layer",
    "prevLayer",
    "nextLayer",
    "normal",
    "bottom",
    "base",
    "liftMm",
    "liftSpeed",
    "restSec",
    "aa",
    "supports",
    "supportStyle",
    "editSupports",
    "fitPreview",
    "exportGoo",
    "view2d",
    "view3d",
  ];
  let lastData: any = null;
  let lastPreviewView: { cx: number; cy: number; scale: number } | null = null;
  let manualAdd: { X: number; Y: number }[] = [];
  let manualRemove: { X: number; Y: number }[] = [];
  let activeView: "2d" | "3d" = "2d";

  function setControlsDisabled(disabled) {
    for (const id of controlIds) $(id).disabled = disabled;
  }
  function renderPreview(data) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const pad = 28;
    const cw = canvas.width - pad * 2,
      ch = canvas.height - pad * 2;
    let cx = 0,
      cy = 0,
      scale = Math.min(cw / bed[0], ch / bed[1]);
    if ($("fitPreview").checked && data.bounds) {
      const [bx0, by0, bx1, by1] = data.bounds;
      const bw = Math.max(2, bx1 - bx0),
        bh = Math.max(2, by1 - by0);
      cx = (bx0 + bx1) / 2;
      cy = (by0 + by1) / 2;
      scale = Math.min(cw / bw, ch / bh) * 0.9;
    }
    lastPreviewView = { cx, cy, scale };
    const tx = (x) => canvas.width / 2 + (x - cx) * scale;
    const ty = (y) => canvas.height / 2 - (y - cy) * scale;
    ctx.save();
    ctx.strokeStyle = "#222c38";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = -Math.floor(bed[0] / 20) * 10; x <= bed[0] / 2; x += 10) {
      ctx.moveTo(tx(x), ty(-bed[1] / 2));
      ctx.lineTo(tx(x), ty(bed[1] / 2));
    }
    for (let y = -Math.floor(bed[1] / 20) * 10; y <= bed[1] / 2; y += 10) {
      ctx.moveTo(tx(-bed[0] / 2), ty(y));
      ctx.lineTo(tx(bed[0] / 2), ty(y));
    }
    ctx.stroke();
    ctx.strokeStyle = "#4f6073";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(
      tx(-bed[0] / 2),
      ty(bed[1] / 2),
      bed[0] * scale,
      bed[1] * scale,
    );
    ctx.fillStyle = "#8a9bb0";
    ctx.font = '11px "Segoe UI", Arial, sans-serif';
    ctx.fillText(bed[0] + " × " + bed[1] + " mm", 12, canvas.height - 10);
    if (!resin) {
      const items = [
        ["#54dfc2", "Walls"],
        ["#74b9ff", "Infill"],
        ["#f472b6", "Bridges"],
        ["#3b82f6", "Brim/Skirt"],
        ["#ffb458", "Supports"],
      ];
      let lx = 12;
      items.forEach(([col, name]) => {
        ctx.fillStyle = col;
        ctx.fillRect(lx, 11, 10, 4);
        ctx.fillStyle = "#9db0c4";
        ctx.fillText(name, lx + 14, 17);
        lx += 14 + ctx.measureText(name).width + 12;
      });
    }
    ctx.restore();

    if (resin) {
      ctx.beginPath();
      for (const path of data.paths) {
        path.forEach(([x, y], i) => ctx[i ? "lineTo" : "moveTo"](tx(x), ty(y)));
        ctx.closePath();
      }
      ctx.fillStyle = "white";
      ctx.fill("evenodd");
    } else {
      const drawStroke = (list, color, width = Math.max(0.75, 0.36 * scale)) => {
        if (!list?.length) return;
        ctx.beginPath();
        for (const path of list)
          path.forEach(([x, y], i) =>
            ctx[i ? "lineTo" : "moveTo"](tx(x), ty(y)),
          );
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
      };
      drawStroke(data.brim, "#3b82f6");
      drawStroke(data.infillPaths, "#74b9ff", Math.max(0.6, 0.32 * scale));
      drawStroke(data.bridges, "#f472b6", Math.max(0.8, 0.36 * scale));
      drawStroke(data.walls || data.paths, "#54dfc2");
      if ($("showTravel").checked && data.paths?.length > 1) {
        ctx.save();
        ctx.strokeStyle = "#b388ff88";
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        for (let i = 1; i < data.paths.length; i++) {
          const prev = data.paths[i - 1].at(-1);
          const next = data.paths[i][0];
          if (prev && next) {
            ctx.moveTo(tx(prev[0]), ty(prev[1]));
            ctx.lineTo(tx(next[0]), ty(next[1]));
          }
        }
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.beginPath();
    for (const path of data.supports)
      path.forEach(([x, y], i) => ctx[i ? "lineTo" : "moveTo"](tx(x), ty(y)));
    ctx.fillStyle = ctx.strokeStyle = "#ffb458";
    if (resin) ctx.fill();
    else ctx.stroke();

    // Show interactive post handles when editing supports
    if ($("editSupports").checked && data.postCoords?.length) {
      ctx.save();
      for (const p of data.postCoords) {
        ctx.beginPath();
        ctx.arc(tx(p.X), ty(p.Y), 4, 0, Math.PI * 2);
        ctx.strokeStyle = p.manual ? "#54dfc2" : "#ffb458";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();
    }
  }
  function currentSettings() {
    const adhVal = $("adhesion").value;
    const adhesion = adhVal.startsWith("brim") ? "brim" : adhVal;
    const brim = adhVal === "brim8" ? 8 : adhVal === "brim4" ? 4 : 0;
    return {
      supports: $("supports").checked,
      supportStyle: $("supportStyle").value,
      manualAdd,
      manualRemove,
      material: $("material").value,
      walls: +$("walls").value,
      pattern: $("pattern").value,
      adhesion,
      brim,
      seam: $("seam").value,
      bridges: true,
      retract: $("retract").valueAsNumber,
      zhop: $("zhop").valueAsNumber,
      firmware: $("firmware").value || "auto",
      elephantFootMm: $("elephantFoot").valueAsNumber || 0,
      pa: $("paVal").valueAsNumber || 0,
      accel: $("accelVal").valueAsNumber || 0,
      wipeMm: $("wipeMm").valueAsNumber || 0,
      arcFitting: $("arcFitting").checked,
      primeTower: $("primeTower").checked,
      colorSwaps: Array.isArray(project.colorSwaps) ? project.colorSwaps : [],
      cooling: $("cooling").checked,
      adaptiveLayers: !resin && $("adaptiveLayers").checked,
      includeGcode: !resin && $("showGcode").checked,
      normal: $("normal").valueAsNumber,
      bottom: $("bottom").valueAsNumber,
      base: $("base").valueAsNumber,
      liftMm: $("liftMm").valueAsNumber,
      liftSpeed: $("liftSpeed").valueAsNumber,
      restSec: $("restSec").valueAsNumber,
      aa: $("aa").checked,
    };
  }
  function toolpathKey() {
    return [
      $("height").value,
      $("infill").value,
      $("pattern").value,
      $("walls").value,
      $("adhesion").value,
      $("supports").checked ? 1 : 0,
      $("supportStyle").value,
      $("adaptiveLayers").checked ? 1 : 0,
      manualAdd.length,
      manualRemove.length,
    ].join("|");
  }
  function attachWorker() {
    worker = new Worker("slicer.js");
    lastStep = 0;
    worker.onerror = () => {
      exporting = false;
      setControlsDisabled(false);
      $("progress").textContent = "Slicing worker unavailable.";
    };
    worker.onmessage = ({ data }) => {
      if (data.reqId !== reqId) return;
      if (data.error) {
        exporting = false;
        lastStep = 0;
        setControlsDisabled(false);
        $("summary").textContent = "";
        $("preflight").hidden = true;
        $("layerInfo").textContent = "";
        $("gcodeBox").hidden = true;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        $("progress").textContent = data.error;
        return;
      }
      if (data.progress) {
        $("progress").textContent =
          "Layer " + data.progress + " / " + slider.max;
        return;
      }
      exporting = false;
      $("generate").disabled = false;
      setControlsDisabled(false);
      $("progress").textContent = "";
      if (data.toolpath3d) {
        if (data.count) slider.max = data.count;
        const curZ =
          lastData?.zMm ?? Number(slider.value) * Number($("height").value);
        populateToolpath3D(data.toolpath3d, data.bed || bed, curZ);
        tpRafKey = toolpathKey();
        return;
      }
      if (data.result) {
        if (data.format === "goo") {
          download(project.bed.replaceAll(" ", "-") + ".goo", data.result);
        } else {
          download(
            resin
              ? "masks.zip"
              : project.bed.replaceAll(" ", "-") +
                  "." +
                  $("material").value +
                  ".simulation.gcode",
            data.result,
          );
        }
        return;
      }
      lastData = data;
      const islandText = data.islands
        ? ` (${data.islands} island${data.islands === 1 ? "" : "s"})`
        : "";
      if (resin) {
        const estMin = data.resinEst
          ? ` · ~${Math.ceil(data.resinEst.totalMinutes)} min est.`
          : "";
        $("summary").textContent =
          `${data.posts} support posts${islandText} · ${data.timing.totalSeconds.toFixed(1)} s total exposure${estMin}`;
        const sc = data.suctionCups?.count || 0;
        $("preflight").hidden = false;
        if (sc > 0) {
          $("preflight").className = "";
          $("preflight").textContent =
            `⚠ ${sc} sealed suction cup${sc === 1 ? "" : "s"} detected (first ~layer ${data.suctionCups.layers[0]}). Try Hollow & drain or Auto-orient.`;
        } else {
          $("preflight").className = "ok";
          $("preflight").textContent = "✓ No sealed suction cups detected.";
        }
      } else {
        const est = data.fdmEst
          ? ` · ${data.fdmEst.filamentMeters.toFixed(2)} m / ${data.fdmEst.weightGrams.toFixed(1)} g ($${data.fdmEst.costUsd.toFixed(2)}) · ~${Math.max(1, Math.ceil(data.fdmEst.minutes))} min`
          : " · 1.75 mm filament";
        const swapsText =
          data.toolChanges > 0
            ? ` · ${data.toolChanges} swap${data.toolChanges === 1 ? "" : "s"}`
            : "";
        $("summary").textContent = `${data.posts} support posts${islandText}${swapsText}${est}`;
        const br = data.bridges?.length || 0;
        if (br > 0 || data.islands > 0) {
          $("preflight").hidden = false;
          $("preflight").className = "";
          const msgs = [];
          if (br > 0)
            msgs.push(`${br} bridge path${br === 1 ? "" : "s"} on this layer`);
          if (data.islands > 0)
            msgs.push(`${data.islands} floating island${data.islands === 1 ? "" : "s"}`);
          $("preflight").textContent = "⚠ " + msgs.join(" · ");
        } else {
          $("preflight").hidden = false;
          $("preflight").className = "ok";
          $("preflight").textContent = "✓ Layer pre-flight clean.";
        }
      }
      if (!resin && $("showGcode").checked && data.gcodePreview) {
        $("gcodeBox").hidden = false;
        $("gcodeBox").textContent = data.gcodePreview;
      } else {
        $("gcodeBox").hidden = true;
      }
      slider.max = data.count;
      slider.value = data.index + 1;
      const zDisplay =
        typeof data.zMm === "number"
          ? data.zMm
          : slider.value * $("height").value;
      $("layerInfo").textContent =
        "Layer " +
        slider.value +
        " / " +
        data.count +
        "   ·   Z " +
        zDisplay.toFixed(3) +
        " mm" +
        (data.adaptive ? " (adaptive)" : "") +
        (resin
          ? " · " +
            (data.index < data.timing.base
              ? data.timing.bottom
              : data.timing.normal) +
            " s exposure"
          : "");
      renderPreview(data);
      if (activeView === "3d" && tpLoaded) {
        clipToolpath3D(zDisplay);
      }
    };
  }
  function request(opts: { exportAll?: boolean; exportGoo?: boolean; getToolpath3d?: boolean } = {}) {
    if (!worker || exporting) {
      worker?.terminate();
      attachWorker();
    }
    const id = ++reqId;
    const step = +$("height").value;
    const needProject = !lastStep || lastStep !== step;
    if (needProject) lastStep = step;
    exporting = Boolean(opts.exportAll || opts.exportGoo);
    $("generate").disabled = true;
    $("progress").textContent = opts.exportGoo
      ? "Encoding .goo…"
      : opts.exportAll
        ? "Generating…"
        : opts.getToolpath3d
          ? "Building 3D toolpath…"
          : "Calculating…";
    if (exporting) setControlsDisabled(true);
    saveSlicePrefs();
    worker!.postMessage({
      reqId: id,
      project: needProject ? project : undefined,
      step,
      index: +slider.value - 1,
      infill: +$("infill").value,
      settings: currentSettings(),
      exportAll: Boolean(opts.exportAll),
      exportGoo: Boolean(opts.exportGoo),
      getToolpath3d: Boolean(opts.getToolpath3d),
    });
  }

  $("view2d").onclick = () => {
    activeView = "2d";
    $("view2d").classList.add("active");
    $("view3d").classList.remove("active");
    $("preview").hidden = false;
    $("preview3d").hidden = true;
    if (lastData) renderPreview(lastData);
  };
  $("view3d").onclick = () => {
    activeView = "3d";
    $("view3d").classList.add("active");
    $("view2d").classList.remove("active");
    $("preview").hidden = true;
    $("preview3d").hidden = false;
    ensureToolpath3D(bed);
    if (!tpLoaded || tpRafKey !== toolpathKey()) {
      request({ getToolpath3d: true });
    } else {
      const zVal = lastData?.zMm ?? Number(slider.value) * Number($("height").value);
      clipToolpath3D(zVal);
    }
  };

  canvas.onclick = (e) => {
    if (!$("editSupports").checked || !lastData || !lastPreviewView) return;
    const rect = canvas.getBoundingClientRect();
    const px = (e.clientX - rect.left) * (canvas.width / rect.width);
    const py = (e.clientY - rect.top) * (canvas.height / rect.height);
    const mmX =
      lastPreviewView.cx + (px - canvas.width / 2) / lastPreviewView.scale;
    const mmY =
      lastPreviewView.cy - (py - canvas.height / 2) / lastPreviewView.scale;
    if (Math.abs(mmX) > bed[0] / 2 || Math.abs(mmY) > bed[1] / 2) return;
    const hit = (lastData.postCoords || []).find(
      (p) => Math.hypot(p.X - mmX, p.Y - mmY) < 2.5,
    );
    if (hit) {
      const addIdx = manualAdd.findIndex(
        (a) => Math.hypot(a.X - hit.X, a.Y - hit.Y) < 2.5,
      );
      if (addIdx >= 0) manualAdd.splice(addIdx, 1);
      else manualRemove.push({ X: hit.X, Y: hit.Y });
    } else {
      manualAdd.push({ X: round2(mmX), Y: round2(mmY) });
    }
    tpLoaded = false;
    request();
  };

  $("material").onchange = () => {
    const m = materials[$("material").value];
    if (m) $("retract").value = String(m.retract);
    request();
  };
  $("fitPreview").checked = false;
  $("fitPreview").onchange = () => {
    if (lastData) renderPreview(lastData);
  };
  $("editSupports").onchange = () => {
    canvas.style.cursor = $("editSupports").checked ? "crosshair" : "";
    if (lastData) renderPreview(lastData);
  };
  $("showTravel").onchange = () => {
    if (lastData) renderPreview(lastData);
  };
  $("showGcode").onchange = () => request();
  $("prevLayer").onclick = () => {
    const next = Math.max(1, Number(slider.value) - 1);
    if (next !== Number(slider.value)) {
      slider.value = String(next);
      request();
    }
  };
  $("nextLayer").onclick = () => {
    const next = Math.min(Number(slider.max), Number(slider.value) + 1);
    if (next !== Number(slider.value)) {
      slider.value = String(next);
      request();
    }
  };
  for (const id of [
    "supports",
    "supportStyle",
    "normal",
    "bottom",
    "base",
    "liftMm",
    "liftSpeed",
    "restSec",
    "aa",
    "pattern",
    "walls",
    "adhesion",
    "seam",
    "retract",
    "zhop",
    "firmware",
    "elephantFoot",
    "paVal",
    "accelVal",
    "wipeMm",
    "arcFitting",
    "primeTower",
    "cooling",
    "adaptiveLayers",
  ])
    $(id).onchange = () => {
      if (activeView === "3d") {
        tpLoaded = false;
        request({ getToolpath3d: true });
      } else {
        request();
      }
    };
  slider.value = 1;
  slider.oninput =
    $("height").onchange =
    $("infill").onchange =
      (e) => {
        if (e.target === slider && activeView === "3d" && tpLoaded) {
          request();
        } else if (e.target !== slider && activeView === "3d") {
          tpLoaded = false;
          request({ getToolpath3d: true });
        } else {
          request();
        }
      };
  $("generate").onclick = () => request({ exportAll: true });
  $("exportGoo").onclick = () => request({ exportGoo: true });
  dialog.showModal();
  request();
};
