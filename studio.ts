import init from "manifold-3d";
import wasmBinary from "manifold-3d/manifold.wasm";
import { combine } from "./boolean.mjs";
let kernel;
init({ wasmBinary })
  .then((m) => {
    m.setup();
    kernel = m;
  })
  .catch(console.error);
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import { beds, shapes, part, valid, mesh, check } from "./model.mjs";
const $ = (id: string) => document.getElementById(id) as any;
const main = document.querySelector("main")!;
const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
main.append(renderer.domElement);
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(38, 1, 0.1, 10000);
camera.up.set(0, 0, 1);
const control = new OrbitControls(camera, renderer.domElement);
const plate = new T.Group(),
  objects = new T.Group(),
  overlay = new T.Group();
const sun = new T.DirectionalLight(0xfff6e8, 2.4),
  rim = new T.DirectionalLight(0xc2ecff, 2);
sun.position.set(-120, -150, 240);
rim.position.set(60, 150, 70);
scene.add(
  plate,
  objects,
  overlay,
  sun,
  rim,
  new T.HemisphereLight(0xffffff, 0x9ab7db, 1.3),
);
function draw() {
  renderer.render(scene, camera);
}
control.addEventListener("change", draw);
new ResizeObserver(() => {
  renderer.setSize(main.clientWidth, main.clientHeight);
  camera.aspect = main.clientWidth / main.clientHeight;
  camera.updateProjectionMatrix();
  draw();
}).observe(main);
let project = { version: 1, bed: "Prusa MK4S", parts: [part("Vase")] },
  projectName = "Plate",
  selected = 0;
let past: string[] = [],
  future: string[] = [];
const snapshot = () => JSON.stringify(project);
const recovery = "omega3d-draft";
try {
  const saved = JSON.parse(localStorage.getItem(recovery) || "null");
  if (valid(saved)) project = saved;
} catch {}
function view(direction = [0.72, -1, 0.76], focus = false) {
  const [w, d, h] = beds[project.bed],
    o = project.parts[selected];
  const target = control.target;
  target.set(0, 0, 20);
  let distance = Math.max(w, d) * 1.78;
  if (focus && o) {
    target.set(o.x, o.y, o.z + o.h / 2);
    distance = Math.max(o.w, o.d, o.h) * 2.6;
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
  const before = snapshot();
  past.push(before);
  while (past.length > 80 || past.reduce((n, x) => n + x.length, 0) > 48000000)
    past.shift();
  fn();
  if (snapshot().length > 16000000) {
    project = JSON.parse(before);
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
  to.push(snapshot());
  project = JSON.parse(from.pop()!);
  refresh();
}
$("undo").onclick = () => historyStep(past, future);
$("redo").onclick = () => historyStep(future, past);
function halfExtent(p) {
  const r = (p.angle * Math.PI) / 180,
    c = Math.abs(Math.cos(r)),
    s = Math.abs(Math.sin(r));
  return [(p.w * c + p.d * s) / 2, (p.w * s + p.d * c) / 2];
}
function add(o) {
  if (project.parts.length >= 50)
    return alert("50 parts per plate in this preview.");
  edit(() => {
    const [w, d] = beds[project.bed];
    const [hx, hy] = halfExtent(o);
    const pad = 2,
      margin = 0.5;
    if (project.parts.length) {
      let best = null,
        bestDist = Infinity;
      const minX = -w / 2 + hx + margin,
        maxX = w / 2 - hx - margin;
      const minY = -d / 2 + hy + margin,
        maxY = d / 2 - hy - margin;
      const existing = project.parts.map((a) => ({ a, h: halfExtent(a) }));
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
        o.x = Math.round(best[0] * 100) / 100;
        o.y = Math.round(best[1] * 100) / 100;
      } else if (project.parts.length === 1) {
        const a = project.parts[0];
        const [ahx, ahy] = halfExtent(a);
        const spanX = 2 * ahx + 2 * hx + pad;
        const spanY = 2 * ahy + 2 * hy + pad;
        if (spanX <= w - 2 * margin && Math.max(hy, ahy) <= d / 2 - margin) {
          const left = -spanX / 2;
          a.x = Math.round((left + ahx) * 100) / 100;
          a.y = 0;
          o.x = Math.round((left + 2 * ahx + pad + hx) * 100) / 100;
          o.y = 0;
        } else if (
          spanY <= d - 2 * margin &&
          Math.max(hx, ahx) <= w / 2 - margin
        ) {
          const bottom = -spanY / 2;
          a.x = 0;
          a.y = Math.round((bottom + ahy) * 100) / 100;
          o.x = 0;
          o.y = Math.round((bottom + 2 * ahy + pad + hy) * 100) / 100;
        } else {
          o.x = Math.min(maxX, Math.max(minX, o.x + 10));
          o.y = Math.min(maxY, Math.max(minY, o.y + 10));
        }
      } else {
        o.x = Math.min(maxX, Math.max(minX, o.x + 10));
        o.y = Math.min(maxY, Math.max(minY, o.y + 10));
      }
    }
    selected = project.parts.push(o) - 1;
  });
}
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
for (const name of Object.keys(beds)) $("printer").add(new Option(name, name));
$("printer").onchange = (e) => {
  edit(() => (project.bed = e.target.value));
  view();
};
function clear(group) {
  for (const item of group.children) {
    item.geometry.dispose();
    item.material.dispose();
  }
  group.clear();
}
function explainInvalid(o, k, v) {
  if (k === "color") return "Enter a valid 6-digit hex colour (e.g. #47cdb6).";
  if (!Number.isFinite(v)) return "Enter a valid number.";
  if (["w", "d", "h"].includes(k))
    return "Width, Depth and Height must be between 1 and 1000 mm.";
  if (["x", "y", "z"].includes(k))
    return "Position values must be between -1000 and 1000 mm.";
  if (k === "angle" || k === "twist")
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
  return "Value is out of range for this shape.";
}
let toolHighlight: T.BoxHelper | null = null;
function updateToolHighlight() {
  if (toolHighlight) {
    overlay.remove(toolHighlight);
    toolHighlight.geometry.dispose();
    (toolHighlight.material as T.Material).dispose();
    toolHighlight = null;
  }
  const el = $("tool");
  if (!el) return;
  const j = Number(el.value);
  const target = objects.children[j];
  if (target) {
    toolHighlight = new T.BoxHelper(target, 0xffb458);
    overlay.add(toolHighlight);
  }
  draw();
}
function refresh() {
  const editor = $("editor");
  const editorAside = editor.closest("aside");
  const savedScroll = editorAside ? editorAside.scrollTop : 0;
  const active = document.activeElement as HTMLElement | null;
  const activeField =
    active && editor.contains(active) ? active.dataset.field || active.id : "";
  selected = Math.max(0, Math.min(selected, project.parts.length - 1));
  toolHighlight = null;
  clear(objects);
  clear(plate);
  clear(overlay);
  const bed = beds[project.bed],
    [w, d, h, type] = bed;
  const base = new T.Mesh(
    new T.BoxGeometry(w, d, 3),
    new T.MeshStandardMaterial({ color: 0x252f3b }),
  );
  base.position.z = -1.55;
  plate.add(base);
  const points = [];
  for (let x = -Math.floor(w / 20) * 10; x <= w / 2; x += 10)
    points.push(x, -d / 2, 0, x, d / 2, 0);
  for (let y = -Math.floor(d / 20) * 10; y <= d / 2; y += 10)
    points.push(-w / 2, y, 0, w / 2, y, 0);
  const lines = new T.BufferGeometry();
  lines.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  plate.add(
    new T.LineSegments(lines, new T.LineBasicMaterial({ color: 0x465563 })),
  );
  $("parts").replaceChildren();
  project.parts.forEach((o, i) => {
    const item = mesh(o);
    objects.add(item);
    const box = new T.Box3().setFromObject(item, true);
    const outOfBounds =
      box.min.x < -w / 2 - 0.001 ||
      box.max.x > w / 2 + 0.001 ||
      box.min.y < -d / 2 - 0.001 ||
      box.max.y > d / 2 + 0.001 ||
      box.min.z < -0.001 ||
      box.max.z > h + 0.001;
    if (i === selected) {
      item.material.emissive.set(0x163330);
      overlay.add(new T.BoxHelper(item, outOfBounds ? 0xff6b6b : 0x5ee0c5));
    } else if (outOfBounds) {
      overlay.add(new T.BoxHelper(item, 0xff6b6b));
    }
    const b = document.createElement("button");
    b.innerHTML = "<i></i>" + o.kind + " " + (i + 1);
    b.firstChild!.style.background = o.color;
    b.className = i === selected ? "active" : "";
    b.onclick = () => {
      selected = i;
      refresh();
    };
    $("parts").append(b);
  });
  $("count").textContent = project.parts.length;
  $("printer").value = project.bed;
  $("size").textContent = type + "   •   " + [w, d, h].join(" × ") + " mm";
  const status = check(objects.children, bed);
  $("status").textContent = "●　" + status;
  $("status").style.color =
    status === "Within build volume" ? "#65e2bf" : "#ffc573";
  const exportBlocked =
    !objects.children.length || status === "Outside build volume";
  $("exportBtn").disabled = exportBlocked;
  $("exportBtn").title = exportBlocked ? status : "";
  const sliceBlocked = status !== "Within build volume";
  $("slice").disabled = sliceBlocked;
  $("slice").title = sliceBlocked
    ? status + " — resolve before slicing"
    : "";
  $("undo").disabled = !past.length;
  $("redo").disabled = !future.length;
  const o = project.parts[selected];
  editor.replaceChildren();
  if (o) {
    editor.innerHTML =
      "<h2>" +
      o.kind +
      " " +
      (selected + 1) +
      '</h2><p id="fieldError" role="alert"></p>';
    function fields(title, keys, labels) {
      const row = document.createElement("section");
      editor.insertAdjacentHTML("beforeend", "<h3>" + title + "</h3>");
      editor.append(row);
      keys.forEach((k, i) => {
        const label = document.createElement("label");
        label.textContent = labels[i];
        const input = document.createElement("input");
        input.type = k === "color" ? "color" : "number";
        input.dataset.field = k;
        input.value = o[k];
        if (k === "holes") {
          input.step = "1";
          input.min = "2";
          input.max = "24";
        } else if (["w", "d", "h"].includes(k)) {
          input.step = "any";
          input.min = "1";
          input.max = "1000";
        } else if (["x", "y", "z", "angle", "twist"].includes(k)) {
          input.step = "any";
          input.min = "-1000";
          input.max = "1000";
        } else if (["bore", "pcd", "bolt", "inset"].includes(k)) {
          input.step = "any";
          input.min = "0.2";
        } else if (k === "radius") {
          input.step = "any";
          input.min = "0";
        } else if (k !== "color") {
          input.step = "any";
        }
        input.onchange = () => {
          const v = k === "color" ? input.value : input.valueAsNumber;
          const test = structuredClone(project);
          test.parts[selected][k] = v;
          if (!valid(test)) {
            input.value = o[k];
            $("fieldError").textContent = explainInvalid(o, k, v);
            input.focus();
            return;
          }
          $("fieldError").textContent = "";
          edit(() => (o[k] = v));
        };
        label.append(input);
        row.append(label);
      });
    }
    fields("Dimensions · mm", ["w", "d", "h"], ["Width", "Depth", "Height"]);
    if (o.kind === "Plate")
      fields(
        "Drilling · mm",
        ["bore", "inset", "radius"],
        ["Hole Ø", "Inset", "Corner R"],
      );
    if (o.kind === "Bushing") fields("Through hole · mm", ["bore"], ["Bore Ø"]);
    if (o.kind === "Flange") {
      fields(
        "Bolt circle · mm",
        ["bore", "pcd", "bolt"],
        ["Bore Ø", "Pitch Ø", "Hole Ø"],
      );
      fields("Circular pattern", ["holes"], ["Holes (2–24)"]);
    }
    fields("Position · mm", ["x", "y", "z"], ["X", "Y", "Base Z"]);
    fields(
      "Rotation · degrees",
      o.kind === "Vase" ? ["angle", "twist"] : ["angle"],
      ["Z axis", "Twist"],
    );
    fields("Appearance", ["color"], ["Preview colour"]);
    editor.insertAdjacentHTML(
      "beforeend",
      '<hr><section><button id="copy">Duplicate</button><button id="drop">Drop to bed</button><button id="remove">Delete</button></section>',
    );
    $("drop").disabled = Math.abs(o.z) < 0.0005;
    $("drop").onclick = () => edit(() => (o.z = 0));
    if (project.parts.length > 1) {
      editor.insertAdjacentHTML(
        "beforeend",
        '<h3>Boolean • selected first</h3><select aria-label="Operation" id="op"><option value="add">Union</option><option value="subtract">Subtract tool</option><option value="intersect">Intersection</option></select><select id="tool" aria-label="Tool body"></select><button id="apply">Combine bodies</button>',
      );
      project.parts.forEach((p, i) => {
        if (i !== selected)
          $("tool").add(new Option(p.kind + " " + (i + 1), String(i)));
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
  if (editorAside) editorAside.scrollTop = savedScroll;
  if (activeField) {
    const restore =
      editor.querySelector(`[data-field="${activeField}"]`) ||
      $(activeField);
    if (restore && !restore.disabled) restore.focus({ preventScroll: true });
  }
  draw();
  try {
    localStorage.setItem(recovery, snapshot());
  } catch {
    $("status").textContent += " · Autosave unavailable";
  }
}
let down = [0, 0];
renderer.domElement.onpointerdown = (e) => (down = [e.clientX, e.clientY]);
renderer.domElement.onclick = (e) => {
  if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
  const ray = new T.Raycaster();
  ray.setFromCamera(
    new T.Vector2(
      (e.offsetX / main.clientWidth) * 2 - 1,
      1 - (e.offsetY / main.clientHeight) * 2,
    ),
    camera,
  );
  const hit = ray.intersectObjects(objects.children)[0];
  if (hit) {
    selected = objects.children.indexOf(hit.object);
    refresh();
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
$("fresh").onclick = () => {
  projectName = "Plate";
  edit(() => (project.parts = []));
  view();
};
$("save").onclick = () => download("omega3d", snapshot());
$("open").onclick = () => $("file").click();
$("file").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    if (f.size > 32000000) throw Error();
    const data = JSON.parse(await f.text());
    if (!valid(data)) throw Error();
    projectName = f.name.replace(/\.omega3d$/i, "") || "Plate";
    edit(() => {
      project = data;
      selected = 0;
    });
    view();
  } catch {
    alert("Invalid or unsupported Omega 3D project.");
  }
};
$("exportBtn").onclick = () => {
  const status = check(objects.children, beds[project.bed]);
  if (
    status !== "Within build volume" &&
    !confirm(status + ". Export separate shells anyway?")
  )
    return;
  download("stl", new STLExporter().parse(objects, { binary: true }));
};
refresh();
view();
window.addEventListener("keydown", (e) => {
  if ($("slicing").open) return;
  if (
    e.target instanceof HTMLInputElement ||
    e.target instanceof HTMLSelectElement ||
    e.target instanceof HTMLTextAreaElement
  )
    return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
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
let worker: Worker | null = null,
  reqId = 0,
  lastStep = 0,
  exporting = false;
const dialog = $("slicing");
$("closeSlice").onclick = () => dialog.close();
dialog.onclose = () => {
  worker?.terminate();
  worker = null;
  lastStep = 0;
  exporting = false;
};
$("slice").onclick = () => {
  const bed = beds[project.bed],
    resin = bed[3] === "Resin";
  $("mode").textContent = bed[3] + " layer preview";
  $("machine").textContent = project.bed;
  $("fdm").hidden = resin;
  $("resin").hidden = !resin;
  $("height").replaceChildren(
    ...(resin ? [0.05, 0.025, 0.1] : [0.2, 0.1, 0.15, 0.25, 0.3]).map(
      (n) => new Option(String(n)),
    ),
  );
  $("warning").textContent = resin
    ? "Exposure metadata only. Masks are 0.1 mm inspection images without machine encoding."
    : "Simulation only. Includes heating and motion. Unverified firmware, PLA, 0.4 mm nozzle. Do not run on hardware.";
  $("generate").textContent = resin
    ? "Export PNG stack"
    : "Export simulation G-code";
  const canvas = $("preview"),
    ctx = canvas.getContext("2d");
  const slider = $("layer");
  const controlIds = [
    "height",
    "infill",
    "layer",
    "normal",
    "bottom",
    "base",
    "supports",
    "fitPreview",
  ];
  let lastData = null;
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
      scale = Math.min(cw / bw, ch / bh) * 0.92;
    }
    const tx = (x) => canvas.width / 2 + (x - cx) * scale;
    const ty = (y) => canvas.height / 2 - (y - cy) * scale;
    // Draw build plate outline and subtle 10 mm grid reference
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
    ctx.fillText(
      bed[0] + " × " + bed[1] + " mm",
      12,
      canvas.height - 10,
    );
    ctx.restore();
    ctx.beginPath();
    for (const path of data.paths) {
      path.forEach(([x, y], i) => ctx[i ? "lineTo" : "moveTo"](tx(x), ty(y)));
      if (resin) ctx.closePath();
    }
    ctx.fillStyle = "white";
    ctx.strokeStyle = "#54dfc2";
    ctx.lineWidth = Math.max(0.75, 0.38 * scale);
    if (resin) ctx.fill("evenodd");
    else ctx.stroke();
    ctx.beginPath();
    for (const path of data.supports)
      path.forEach(([x, y], i) => ctx[i ? "lineTo" : "moveTo"](tx(x), ty(y)));
    ctx.fillStyle = ctx.strokeStyle = "#ffb458";
    if (resin) ctx.fill();
    else ctx.stroke();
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
        $("layerInfo").textContent = "";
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
      if (data.result) {
        download(
          resin
            ? "masks.zip"
            : project.bed.replaceAll(" ", "-") + ".simulation.gcode",
          data.result,
        );
        return;
      }
      lastData = data;
      $("summary").textContent =
        data.posts +
        " support posts" +
        (resin
          ? " · " + data.timing.totalSeconds.toFixed(1) + " s total exposure"
          : " · 1.75 mm filament");
      slider.max = data.count;
      slider.value = data.index + 1;
      $("layerInfo").textContent =
        "Layer " +
        slider.value +
        " / " +
        data.count +
        "   ·   Z " +
        (slider.value * $("height").value).toFixed(3) +
        " mm" +
        (resin
          ? " · " +
            (data.index < data.timing.base
              ? data.timing.bottom
              : data.timing.normal) +
            " s exposure"
          : "");
      renderPreview(data);
    };
  }
  function request(exportAll = false) {
    if (!worker || exporting) {
      worker?.terminate();
      attachWorker();
    }
    const id = ++reqId;
    const step = +$("height").value;
    const needProject = !lastStep || lastStep !== step;
    if (needProject) lastStep = step;
    exporting = exportAll;
    $("generate").disabled = true;
    $("progress").textContent = exportAll ? "Generating…" : "Calculating…";
    if (exportAll) setControlsDisabled(true);
    worker!.postMessage({
      reqId: id,
      project: needProject ? project : undefined,
      step,
      index: +slider.value - 1,
      infill: +$("infill").value,
      settings: {
        supports: $("supports").checked,
        normal: $("normal").valueAsNumber,
        bottom: $("bottom").valueAsNumber,
        base: $("base").valueAsNumber,
      },
      exportAll,
    });
  }
  $("fitPreview").checked = false;
  $("fitPreview").onchange = () => {
    if (lastData) renderPreview(lastData);
  };
  for (const id of ["supports", "normal", "bottom", "base"])
    $(id).onchange = () => request();
  slider.value = 1;
  slider.oninput =
    $("height").onchange =
    $("infill").onchange =
      () => request();
  $("generate").onclick = () => request(true);
  dialog.showModal();
  request();
};
