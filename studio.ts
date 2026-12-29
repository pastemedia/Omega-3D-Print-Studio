import {scanPanel} from "./scan-panel.mjs";
import { picturePanel } from "./picture-panel.mjs";
import { headEnvelope } from "./nozzle-review.mjs";
import { checkProposedEdit } from "./guard-panel.mjs";
import { reviewAssembly } from "./assembly-review.mjs";
import { replaceShape } from "./fillet-assembly.mjs";
import { filletPreview } from "./fillet-preview.mjs";
import { recoveryPanel } from "./recovery.mjs";
import { temperatureBands } from "./temperature.mjs";
import { flowJob } from "./flow-calibration.mjs";
import { showReview } from "./path-panel";
import { showIslands } from "./island-panel";
import { inspectionPanel } from "./inspection";
import { footprint, gpuStroke, gpuAvailable } from "./brush";
import { catalog } from "./catalog.mjs";
import { printerLibrary } from "./library";
import { viewportCache } from "./viewport.mjs";
import { materialPanel } from "./materials";
const viewCache = viewportCache();
import { motionPanel } from "./motion";
import { slaMachines } from "./sla.mjs";
import { maxBinary } from "./dense.mjs";
import { adjustable, addLoop } from "./design.mjs";
import { center, surfaceAnchor } from "./pose.mjs";
import { inspectMesh } from "./topology.mjs";
import { featureEditor } from "./editor";
import {
  syncInstances,
  detachRemoved,
  mate,
  moveGroup,
  rebuild,
  ungroup,
} from "./design.mjs";
import { measures, fromTriangles } from "./stl.mjs";
import { machines, planPlate, calibration, repeatedCube } from "./driver.mjs";
import { importModels, to3MF } from "./formats.mjs";
import { changeShape } from "./tools.mjs";
import { maxBytes } from "./stl.mjs";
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
import {
  builtInBeds,
  beds,
  shapes,
  part,
  valid,
  mesh,
  check,
} from "./model.mjs";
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
  objects = new T.Group();
const sun = new T.DirectionalLight(0xfff6e8, 2.4),
  rim = new T.DirectionalLight(0xc2ecff, 2);
sun.position.set(-120, -150, 240);
rim.position.set(60, 150, 70);
scene.add(
  plate,
  objects,
  sun,
  rim,
  new T.HemisphereLight(0xffffff, 0x9ab7db, 1.3),
);
function draw() {
  renderer.render(scene, camera);
  const rotation = camera.quaternion.clone().invert();
  $("triad").innerHTML = ["X", "Y", "Z"]
    .map((axis, i) => {
      const a = new T.Vector3().setComponent(i, 1).applyQuaternion(rotation);
      const c = ["#ff8986", "#75e9b9", "#8cbaff"][i];
      return (
        '<line stroke="' +
        c +
        '" x2="' +
        a.x * 26 +
        '" y2="' +
        -a.y * 26 +
        '" stroke-width="2"/><text fill="' +
        c +
        '" x="' +
        a.x * 35 +
        '" y="' +
        (-a.y * 35 + 4) +
        '">' +
        axis +
        "</text>"
      );
    })
    .join("");
}
control.addEventListener("change", draw);
new ResizeObserver(() => {
  renderer.setSize(main.clientWidth, main.clientHeight);
  camera.aspect = main.clientWidth / main.clientHeight;
  camera.updateProjectionMatrix();
  draw();
}).observe(main);
let project = { version: 1, bed: "Prusa MK4S", parts: [part("Vase")] },
  selected = 0;
let past: string[] = [],
  future: string[] = [];
const snapshot = () => JSON.stringify(project);
document.body.inert = true;
let autosave;
function view(direction = [0.72, -1, 0.76], focus = false) {
  const [w, d, h] = beds[project.bed],
    o = project.parts[selected];
  const target = control.target;
  target.set(0, 0, 20);
  let distance = Math.max(w, d) * 1.78;
  if (focus && o) {
    target.set(o.x, o.y, o.z + o.h / 2);
    distance = Math.hypot(o.w, o.d, o.h) * 2.05;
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
function edit(fn: () => void, alreadySolved = false) {
  const before = snapshot();
  const previousSelection = selected;
  const previous = project;
  const oldMembers = project.parts.slice();
  try {
    fn();
    if (previous === project && oldMembers.length > project.parts.length)
      detachRemoved(project.parts, oldMembers);
    if (!alreadySolved) rebuild(project.parts);
  } catch (error) {
    project = JSON.parse(before);
    selected = previousSelection;
    refresh();
    alert(error.message);
    return;
  }
  for (const member of project.parts)
    if (
      member.group &&
      project.parts.filter((p) => p.group === member.group).length === 1
    )
      delete member.group;
  if (snapshot().length > 96000000 || !valid(project)) {
    project = JSON.parse(before);
    selected = previousSelection;
    refresh();
    alert("Edit exceeds project size or geometry limits.");
    return;
  }
  past.push(before);
  while (past.length > 80 || past.reduce((n, x) => n + x.length, 0) > 160000000)
    past.shift();
  future = [];
  refresh();
  return true;
}
$("guardEnable").onchange = () => {
  $("guardRotation").disabled = $("guardTravel").disabled =
    !$("guardEnable").checked;
  $("assembly").classList.toggle("active", $("guardEnable").checked);
  $("assembly").title = $("guardEnable").checked
    ? "Overlap check enabled for numeric and mate edits"
    : "Assembly constraints";
};
function propose(next, fit = false, translation = false, rotation = undefined) {
  if (!$("guardEnable").checked || next.parts.length < 2) {
    if (edit(() => (project = next)) && fit) view();
    return;
  }
  const source = project,
    before = snapshot();
  try {
    rebuild(next.parts);
    if (!valid(next) || JSON.stringify(next).length > 96000000)
      throw Error("Edit exceeds project limits.");
    checkProposedEdit(
      project.parts,
      next.parts,
      () => {
        if (source !== project || snapshot() !== before)
          return alert("Project changed. Retry the edit.");
        if (edit(() => (project = next), true) && fit) view();
      },
      refresh,
      translation && $("guardTravel").checked,
      $("guardRotation").checked ? rotation : undefined,
    );
  } catch (e) {
    refresh();
    alert(e.message);
  }
}
function historyStep(from: string[], to: string[]) {
  if (!from.length) return;
  to.push(snapshot());
  project = JSON.parse(from.pop()!);
  refresh();
}
$("undo").onclick = () => historyStep(past, future);
$("redo").onclick = () => historyStep(future, past);
function add(o, source = null) {
  if (project.parts.length >= 50)
    return alert("50 parts per plate in this preview.");
  return edit(() => {
    const [w, d] = beds[project.bed];
    const gap = Math.max(o.w, o.d) / 2 + 2;
    let found = false;
    if (project.parts.length)
      for (let y = -d / 2 + gap; y <= d / 2 - gap && !found; y += 5)
        for (let x = -w / 2 + gap; x <= w / 2 - gap; x += 5) {
          if (
            project.parts.every(
              (a) =>
                Math.max(Math.abs(a.x - x), Math.abs(a.y - y)) >
                gap + Math.hypot(a.w, a.d) / 2,
            )
          ) {
            Object.assign(o, { x, y });
            found = true;
            break;
          }
        }
    if (source) {
      source.family ??=
        1 + Math.max(0, ...project.parts.map((p) => p.family || 0));
      o.family = source.family;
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
    '<svg width="30" height="30"><path fill-rule="evenodd" d="' +
    paths[i] +
    '"/></svg>' +
    kind;
  b.onclick = () => add(part(kind));
  $("palette").append(b);
});
for (const name of Object.keys(builtInBeds))
  $("printer").add(new Option(name, name));
printerLibrary(objects, (id) => {
  edit(() => (project.bed = id));
  view();
});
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
let picking;
function endPicking() {
  if (!picking) return;
  picking = null;
  $("brush").onchange();
}
function refresh() {
  $("slaOpen").hidden = !Object.hasOwn(slaMachines, project.bed);
  endPicking();
  if (stroke) finishStroke({ pointerId: stroke.id, type: "cancel" });
  selected = Math.max(0, Math.min(selected, project.parts.length - 1));
  objects.clear();
  const visibleBodies = viewCache.update(project.parts);
  $("renderOpen").disabled = !visibleBodies.length;
  $("inspectPrint").disabled = !visibleBodies.length;
  clear(plate);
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
    const item = visibleBodies[i];
    objects.add(item);
    if (i === selected) item.material.emissive.set(0x091314);
    const b = document.createElement("button");
    b.innerHTML = "<i></i>" + o.kind + " " + (i + 1);
    b.firstChild!.style.background = o.color;
    if (o.feature) b.lastChild.textContent = o.feature.type + " " + (i + 1);
    if (o.family) b.append(" · Linked " + o.family);
    if (o.group) b.append(" · A" + o.group);
    b.className = i === selected ? "active" : "";
    if (o.group && o.group === project.parts[selected]?.group)
      b.classList.add("linked");
    item.material.wireframe = $("edges").classList.contains("active");
    b.onclick = () => {
      selected = i;
      refresh();
    };
    $("parts").append(b);
  });
  plate.children[1].visible = !$("gridToggle").classList.contains("active");
  $("motion").disabled = project.parts.length < 2;
  $("assembly").disabled =
    project.parts.length < 2 && !project.parts[selected]?.group;
  $("count").textContent = project.parts.length;
  $("printer").querySelector("[data-preset]")?.remove();
  const preset = catalog.get(project.bed);
  if (preset) {
    const option = new Option(preset.name, project.bed);
    option.dataset.preset = "true";
    $("printer").add(option);
  }
  $("printer").value = project.bed;
  $("size").textContent =
    type +
    "   •   " +
    [w, d, h].join(" × ") +
    " mm" +
    (preset ? " · Planning only" : "");
  const status = check(objects.children, bed);
  $("status").textContent = "●　" + status;
  $("status").style.color =
    status === "Within build volume" ? "#65e2bf" : "#ffc573";
  $("export3").disabled =
    !objects.children.length || status === "Outside build volume";
  $("exportBtn").disabled =
    !objects.children.length || status === "Outside build volume";
  $("undo").disabled = !past.length;
  $("redo").disabled = !future.length;
  const o = project.parts[selected],
    editor = $("editor");
  editor.replaceChildren();
  if (o) {
    editor.innerHTML = "<h2>" + o.kind + " " + (selected + 1) + "</h2>";
    const m = viewCache.metrics(objects.children[selected].geometry);
    const info = document.createElement("p");
    info.id = "metrics";
    info.textContent =
      m.triangles.toLocaleString() +
      " triangles · " +
      (m.volume / 1000).toFixed(3) +
      " cm³ · " +
      (m.area / 100).toFixed(2) +
      " cm²";
    info.title =
      "Mesh volume and surface area. Material usage depends on print settings.";
    if (o.feature)
      editor.querySelector("h2").textContent =
        o.feature.type + " " + (selected + 1);
    editor.append(info);
    if (o.feature || o.kind === "Box") {
      const revise = document.createElement("button");
      revise.className = "revise";
      revise.textContent = o.feature
        ? "Edit " + o.feature.type
        : "Fillet box edges";
      revise.onclick = () => openFeature(o.feature?.type || "Fillet", o);
      editor.append(revise);
    }
    if (o.kind === "Solid" && !o.feature && !o.group) {
      const fit = document.createElement("button");
      fit.textContent = "Centre & fit to bed";
      fit.onclick = () => {
        const box = new T.Box3().setFromObject(
          objects.children[selected],
          true,
        );
        const scale = Math.min(
          1,
          (w - 2) / (2 * Math.max(o.x - box.min.x, box.max.x - o.x)),
          (d - 2) / (2 * Math.max(o.y - box.min.y, box.max.y - o.y)),
          (h - 1) / o.h,
        );
        if (Math.min(o.w, o.d, o.h) * scale < 1)
          return alert("Scaling would reduce a dimension below 1 mm.");
        edit(() => {
          Object.assign(o, {
            x: 0,
            y: 0,
            z: 0,
            w: o.w * scale,
            d: o.d * scale,
            h: o.h * scale,
          });
          syncInstances(project.parts, o);
        });
        view(undefined, true);
      };
      editor.append(fit);
    }
    function fields(title, keys, labels) {
      const row = document.createElement("section");
      editor.insertAdjacentHTML("beforeend", "<h3>" + title + "</h3>");
      editor.append(row);
      keys.forEach((k, i) => {
        const label = document.createElement("label");
        label.textContent = labels[i];
        const input = document.createElement("input");
        input.type = k === "color" ? "color" : "number";
        input.value = o[k] ?? 0;
        if (o.feature && ["w", "d", "h"].includes(k)) {
          input.disabled = true;
          input.value = +o[k].toFixed(3);
        }
        input.step = "any";
        input.onchange = () => {
          const v = k === "color" ? input.value : input.valueAsNumber;
          const test = structuredClone(project);
          const rigid =
            o.group && ["x", "y", "z", "angle", "roll", "pitch"].includes(k);
          if (rigid) moveGroup(test.parts, selected, k, v);
          else test.parts[selected][k] = v;
          if (!valid(test)) {
            input.value = o[k] ?? 0;
            if (o.feature && ["w", "d", "h"].includes(k)) {
              input.disabled = true;
              input.value = +o[k].toFixed(3);
            }
            alert(
              "Check dimensions (1–1000 mm). Holes must fit without touching. Corner radius must not exceed inset.",
            );
            return;
          }
          if (k !== "color" && $("guardEnable").checked) {
            syncInstances(test.parts, test.parts[selected]);
            propose(
              test,
              false,
              ["x", "y", "z"].includes(k),
              ["angle", "pitch", "roll"].includes(k)
                ? { index: selected, field: k, value: v }
                : undefined,
            );
            return;
          }
          edit(() => {
            if (rigid) moveGroup(project.parts, selected, k, v);
            else o[k] = v;
            syncInstances(project.parts, o);
          });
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
    fields("Tilt · degrees", ["roll", "pitch"], ["X rotation", "Y rotation"]);
    const drop = document.createElement("button");
    drop.textContent = "Drop to bed";
    drop.onclick = () => {
      const base = Math.min(
        ...project.parts.map((p, i) =>
          p === o || (o.group && p.group === o.group)
            ? new T.Box3().setFromObject(objects.children[i], true).min.z
            : Infinity,
        ),
      );
      const next = structuredClone(project);
      moveGroup(next.parts, selected, "z", o.z - base);
      propose(next, false, true);
    };
    editor.append(drop);
    fields("Appearance", ["color"], ["Body colour · 3MF material"]);
    editor.insertAdjacentHTML(
      "beforeend",
      '<hr><section><button id="copy">Duplicate</button><button id="remove">Delete</button></section><section><button id="linkCopy">Linked copy</button><button id="unlink">Unlink</button></section>',
    );
    if (project.parts.length > 1) {
      editor.insertAdjacentHTML(
        "beforeend",
        '<h3>Boolean • selected first</h3><select aria-label="Operation" id="op"><option value="add">Union</option><option value="subtract">Subtract tool</option><option value="intersect">Intersection</option></select><select id="tool" aria-label="Tool body"></select><button id="apply">Combine bodies</button>',
      );
      project.parts.forEach((p, i) => {
        if (i !== selected)
          $("tool").add(new Option(p.kind + " " + (i + 1), String(i)));
      });
      $("apply").onclick = () => {
        try {
          if (!kernel)
            throw Error(
              "Geometry engine unavailable. Try again after loading.",
            );
          const j = Number($("tool").value);
          const result = combine(kernel, o, project.parts[j], $("op").value);
          edit(() => {
            project.parts[selected] = { ...result, finish: o.finish };
            project.parts.splice(j, 1);
            if (j < selected) selected--;
          });
        } catch (e) {
          alert(e.message || "Check the geometry and overlap.");
        }
      };
    }
    $("copy").onclick = () => {
      const copy = structuredClone(o);
      ungroup(copy);
      delete copy.family;
      add(copy);
    };
    $("linkCopy").onclick = () => {
      const copy = structuredClone(o);
      ungroup(copy);
      add(copy, o);
    };
    $("unlink").disabled = !o.family;
    $("unlink").onclick = () =>
      edit(() => {
        delete o.family;
      });
    $("remove").onclick = () => edit(() => project.parts.splice(selected, 1));
  }
  $("meshRound").disabled = $("roundEdges").disabled = !project.parts[selected];
  updateReport();
  draw();
  autosave?.(snapshot(), project);
}
let down = [0, 0];
function surface(e) {
  const ray = new T.Raycaster();
  ray.setFromCamera(
    new T.Vector2(
      (e.offsetX / main.clientWidth) * 2 - 1,
      1 - (e.offsetY / main.clientHeight) * 2,
    ),
    camera,
  );
  return ray.intersectObjects(objects.children)[0];
}
const viewport = renderer.domElement;
let stroke;
// Coalesce input while a stroke snapshot is being meshed. Keep raycasts on
// the original surface so the preview never feeds back into displacement.
function previewStroke(s) {
  if (s.busy) return;
  const count = s.samples.length;
  s.busy = true;
  s.worker.onmessage = ({ data }) => {
    if (stroke !== s || !objects.children.includes(s.object)) return;
    s.busy = false;
    s.result = data.solid;
    s.error = data.error;
    s.count = count;
    if (s.released && count !== s.samples.length) return previewStroke(s);
    if (s.released) {
      finishStroke({ pointerId: s.id, type: "commit" });
      return;
    }
    if (s.gpu && count !== s.samples.length) return previewStroke(s);
    s.gpu?.hide();
    if (data.solid) {
      clear(s.overlay);
      s.object.material.visible = false;
      const body = mesh(data.solid);
      s.overlay.add(body);
      s.tint.follow(body);
      draw();
      $("hint").textContent =
        s.action +
        " · Live · " +
        count +
        " samples · " +
        (s.samples.length === count ? "Release to commit" : "Refining…");
    } else {
      clear(s.overlay);
      s.object.material.visible = true;
      s.tint.follow(s.object);
      draw();
      $("hint").textContent = data.error;
    }
    if (s.samples.length !== count) previewStroke(s);
  };
  s.worker.postMessage({
    o: s.sent ? undefined : project.parts[objects.children.indexOf(s.object)],
    action: s.action,
    options: { ...s.options, radius: s.radius, samples: s.samples },
  });
  s.sent = true;
}

function sample(e, hit = surface(e)) {
  if (!hit || hit.object !== stroke.object || stroke.samples.length >= 128)
    return;
  const normal = hit.face.normal
    .clone()
    .transformDirection(hit.object.matrixWorld);
  const pressure =
    stroke.options.pressure && e.pointerType === "pen"
      ? Math.min(1, Math.max(0, e.pressure))
      : 1;
  stroke.tint.move(hit.point, normal, pressure);
  stroke.ring.position.copy(hit.point);
  stroke.ring.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), normal);
  const last = stroke.samples.at(-1);
  if (
    last &&
    new T.Vector3(...last.point).distanceTo(hit.point) < stroke.radius / 5
  )
    return draw();
  stroke.samples.push({
    pressure,
    point: hit.point.toArray(),
    normal: normal.toArray(),
  });
  stroke.gpu?.show();
  draw();
  $("hint").textContent =
    stroke.action +
    " · " +
    stroke.samples.length +
    (stroke.gpu
      ? " samples · GPU preview · Validating…"
      : " samples · Updating preview…");
  previewStroke(stroke);
}
viewport.addEventListener(
  "pointerdown",
  (e) => {
    down = [e.clientX, e.clientY];
    if (e.button !== 0 || $("brush").value === "Off" || stroke) return;
    const hit = surface(e);
    if (!hit) return;
    control.enabled = false;
    viewport.setPointerCapture(e.pointerId);
    stroke = {
      worker: new Worker("hollow.js", { type: "module" }),
      overlay: new T.Group(),
      options: {
        pressure: $("penPressure").checked,
        strength: $("strength").valueAsNumber,
        mirror: $("mirror").checked,
        frontOnly: $("frontOnly").checked,
        falloff: $("falloff").value,
        dynamic: $("dynamic").checked,
        detail: $("relativeDetail").checked
          ? Math.min(25, Math.max(0.2, $("radius").valueAsNumber / 4))
          : $("detail").valueAsNumber,
      },
      id: e.pointerId,
      object: hit.object,
      action: $("brush").value,
      samples: [],
      radius: $("radius").valueAsNumber,
    };
    const radius = Math.min(100, Math.max(0.5, stroke.radius || 1));
    stroke.ring = new T.Mesh(
      new T.RingGeometry(radius * 0.985, radius, 96),
      new T.MeshBasicMaterial({
        side: T.DoubleSide,
        color: 0xffcb72,
        depthTest: false,
        transparent: true,
        opacity: 0.95,
      }),
    );
    stroke.ring.renderOrder = 10;
    const active = stroke;
    active.tint = footprint(hit.object, active.options, radius);
    if (
      $("gpuPreview").checked &&
      !project.parts[objects.children.indexOf(hit.object)].packed
    ) {
      active.gpu = gpuStroke(active, renderer);
      if (active.gpu) scene.add(active.gpu.body);
    }
    active.worker.onerror = () =>
      abortStroke(active, "Sculpt worker failed. Plate unchanged.");
    scene.add(active.overlay, active.ring, active.tint.overlay);
    sample(e, hit);
  },
  true,
);
viewport.onpointermove = (e) => {
  if (stroke?.id === e.pointerId && !stroke.released) sample(e);
};
const pendingStroke = $("pendingStroke");
function abortStroke(s, message) {
  if (!s || s !== stroke) return;
  finishStroke({ pointerId: s.id, type: "cancel" });
  $("feedback").textContent = message;
}
$("cancelStroke").onclick = () => abortStroke(stroke, "Stroke cancelled.");
pendingStroke.oncancel = () => abortStroke(stroke, "Stroke cancelled.");
function finishStroke(e) {
  if (!stroke || stroke.id !== e.pointerId) return;
  if (stroke.released && !["commit", "cancel"].includes(e.type)) return;
  if (e.type === "pointerup" && stroke.busy) {
    const active = stroke;
    active.released = true;
    active.timer = setTimeout(
      () => abortStroke(active, "Stroke timed out. Try coarser detail."),
      60000,
    );
    pendingStroke.showModal();
    return;
  }
  clearTimeout(stroke.timer);
  if (pendingStroke.open) pendingStroke.close();
  if (stroke.gpu) {
    scene.remove(stroke.gpu.body);
    stroke.gpu.body.material.dispose();
  }
  scene.remove(stroke.tint.overlay);
  stroke.tint.overlay.material.dispose();
  const error = stroke.error;
  const { object, action, samples, worker, overlay, result, count } = stroke;
  scene.remove(stroke.ring);
  stroke.ring.geometry.dispose();
  stroke.ring.material.dispose();
  stroke = null;
  worker.terminate();
  object.material.visible = true;
  clear(overlay);
  scene.remove(overlay);
  draw();
  control.enabled = true;
  $("brush").onchange();
  const i = objects.children.indexOf(object);
  if (!["pointerup", "commit"].includes(e.type) || i < 0) return;
  selected = i;
  if (result && count === samples.length) {
    if (!edit(() => replaceBody(i, result))) return;
    $("feedback").textContent = action + " applied · Undo to revert";
  } else $("feedback").textContent = error || "Stroke could not be completed.";
}
viewport.onpointerup =
  viewport.onpointercancel =
  viewport.onlostpointercapture =
    finishStroke;
viewport.onclick = (e) => {
  if (
    $("brush").value !== "Off" ||
    Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4
  )
    return;
  const hit = surface(e);
  if (picking) {
    const { a, b, gap, picks } = picking;
    const index = picks.length ? b : a;
    if (!hit || objects.children[index] !== hit.object) {
      $("hint").textContent =
        "Pick component " + (index + 1) + " · Esc cancels";
      return;
    }
    picks.push(
      surfaceAnchor(
        project.parts[index],
        hit.object.worldToLocal(hit.point.clone()),
        hit.face.normal,
      ),
    );
    if (picks.length === 1) {
      $("hint").textContent =
        "Pick reference surface on component " + (b + 1) + " · Esc cancels";
      return;
    }
    endPicking();
    try {
      const next = structuredClone(project);
      mate(next.parts, a, b, "Surface", gap, picks);
      propose(next, false, true);
    } catch (err) {
      alert(err.message);
    }
    return;
  }
  if (hit) {
    selected = objects.children.indexOf(hit.object);
    refresh();
  }
};
function updateReport() {
  const g = objects.children[selected]?.geometry;
  $("report").textContent = "Select a part.";
  if (!$("engineering").open || !g) return;
  if (project.parts[selected].packed) {
    $("report").textContent =
      g.attributes.position.count.toLocaleString() +
      " indexed vertices · " +
      (g.index.count / 3).toLocaleString() +
      " triangles · Closed edges verified";
    return;
  }
  const r = inspectMesh(g);
  $("report").textContent =
    r.vertices +
    " vertices · " +
    r.faces +
    " triangles · " +
    r.area.toFixed(1) +
    " mm² · " +
    r.boundary +
    " boundary edges · " +
    r.nonmanifold +
    " edges shared by 3+ faces · " +
    r.degenerate +
    " degenerate faces";
}
$("engineering").ontoggle = updateReport;
$("simplify").onclick = () =>
  runMeshTask("Simplify", { tolerance: $("tolerance").valueAsNumber });
$("hull").onclick = () => runMeshTask("Hull", {});
function download(ext, data) {
  const a = document.createElement("a");
  a.download = "Plate." + ext;
  a.href = URL.createObjectURL(
    new Blob([data], { type: "application/octet-stream" }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
$("fresh").onclick = () => {
  edit(() => (project.parts = []));
  view();
};
$("save").onclick = () => download("omega3d", snapshot());
$("importSTL").onclick = () => $("stl").click();
$("stl").onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    const stl = /\.stl$/i.test(file.name);
    if (file.size > (stl ? maxBinary : maxBytes))
      throw Error(
        "Use binary STL up to 2 million triangles or another model up to 24 MB.",
      );
    if (!kernel)
      throw Error("Geometry engine unavailable. Try again after loading.");
    $("feedback").textContent = "Reading model…";
    const data = await file.arrayBuffer();
    const models =
      stl &&
      data.byteLength > 5000084 &&
      84 + 50 * new DataView(data).getUint32(80, true) === data.byteLength
        ? await new Promise<any[]>((resolve, reject) => {
            const w = new Worker("dense-worker.js", { type: "module" });
            w.onmessage = ({ data }) => {
              w.terminate();
              if (data.error) reject(Error(data.error));
              else resolve([data.solid]);
            };
            w.onerror = () => {
              w.terminate();
              reject(Error("Dense mesh import failed."));
            };
            w.postMessage(data, [data]);
          })
        : await importModels(kernel, file.name, data);
    if (
      project.parts.length + models.length > 50 ||
      !valid({ ...project, parts: models })
    )
      throw Error("Too many bodies or invalid dimensions.");
    if (snapshot().length + JSON.stringify(models).length > 95999990)
      throw Error("Import exceeds project size limit.");
    const imported =
      models.length === 1
        ? add(models[0])
        : edit(() => {
            selected = project.parts.length;
            project.parts.push(...models);
          });
    if (!imported) throw Error("Import cancelled. Plate unchanged.");
    const sum = (k) => models.reduce((n, p) => n + (p[k] ?? 0), 0);
    $("feedback").textContent =
      models.length +
      " bodies · " +
      sum("removed") +
      " faces removed · " +
      sum("flipped") +
      " reoriented" +
      (sum("patched")
        ? " · " +
          sum("patched") +
          " small holes filled · inspect before printing"
        : "");
    view(undefined, models.length === 1);
  } catch (error) {
    $("feedback").textContent = error.message;
    alert(error.message);
  }
};
$("open").onclick = () => $("file").click();
$("file").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    if (f.size > 96000000) throw Error();
    const data = JSON.parse(await f.text());
    if (!valid(data)) throw Error();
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
window.addEventListener("keydown", (e) => {
  if (document.body.inert) return;
  if (e.key === "Escape" && stroke) {
    e.preventDefault();
    abortStroke(stroke, "Stroke cancelled.");
    return;
  }
  if (e.key === "Escape") endPicking();
  if (document.querySelector("dialog[open]")) return;
  if (e.target instanceof HTMLInputElement) return;
  const action = e.ctrlKey
    ? { s: "save", o: "open", z: "undo", y: "redo", d: "copy" }[
        e.key.toLowerCase()
      ]
    : e.key === "Delete"
      ? "remove"
      : null;
  if (action) {
    e.preventDefault();
    $(action)?.click();
  }
});
let worker: Worker;
const dialog = $("slicing");
$("closeSlice").onclick = () => dialog.close();
dialog.onclose = () => worker?.terminate();
$("slice").onclick = () => {
  const bed = beds[project.bed],
    resin = bed[3] === "Resin";
  $("generate").hidden =
    catalog.has(project.bed) || (machines[project.bed]?.tools || 1) > 1;
  $("mode").textContent = bed[3] + " layer preview";
  $("machine").textContent = project.bed;
  $("fdm").hidden = resin;
  $("swapLabel").hidden = project.bed !== "Prusa MK4S";
  $("swaps").value = "";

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
  if ($("generate").hidden)
    $("warning").textContent =
      "Geometry preview only. Use Production & cost for tool assignment and wipe tower slicing.";
  if (catalog.has(project.bed))
    $("warning").textContent =
      "Geometry preview only. Confirm placement, nozzle and process settings in your manufacturer slicer.";
  const canvas = $("preview"),
    ctx = canvas.getContext("2d");
  const slider = $("layer");
  let readyStep = 0;
  function request(exportAll = false) {
    const step = +$("height").value;
    const reuse = readyStep === step && step > 0;
    readyStep = 0;
    if (!reuse) {
      worker?.terminate();
      worker = new Worker("slicer.js");
    }
    $("generate").disabled = true;
    $("progress").textContent = exportAll ? "Generating…" : "Calculating…";
    if (!exportAll) {
      $("summary").textContent = "";
      ctx.clearRect(0, 0, 720, 600);
      $("layerInfo").textContent = "";
    }
    for (const id of [
      "height",
      "infill",
      "layer",
      "normal",
      "bottom",
      "base",
      "supports",
      "swaps",
    ])
      $(id).disabled = exportAll;
    function finish(message) {
      $("progress").textContent = message;
      for (const id of [
        "height",
        "infill",
        "layer",
        "normal",
        "bottom",
        "base",
        "supports",
        "swaps",
      ])
        $(id).disabled = false;
    }
    worker.onerror = () => finish("Slicing worker unavailable.");
    worker.onmessage = ({ data }) => {
      if (data.error) return finish(data.error);
      if (!data.progress) readyStep = step;
      if (data.progress) {
        $("progress").textContent =
          "Layer " + data.progress + " / " + slider.max;
        return;
      }
      $("generate").disabled = false;
      finish("");
      if (data.result) {
        download(
          resin
            ? "masks.zip"
            : project.bed.replaceAll(" ", "-") + ".simulation.gcode",
          data.result,
        );
        return;
      }
      $("summary").textContent =
        data.posts +
        " support posts" +
        (resin
          ? " · " + data.timing.totalSeconds.toFixed(1) + " s total exposure"
          : " · 1.75 mm filament" +
            (data.swaps ? " · Segment " + (1 + data.filament) : ""));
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
      const points = data.paths.concat(data.supports).flat();
      let extent = 1;
      for (const [x, y] of points)
        extent = Math.max(extent, Math.abs(x), Math.abs(y));
      const scale = 272 / extent;
      ctx.beginPath();
      for (const path of data.paths) {
        path.forEach(([x, y], i) =>
          ctx[i ? "lineTo" : "moveTo"](360 + x * scale, 300 - y * scale),
        );
        if (resin) ctx.closePath();
      }
      ctx.fillStyle = "white";
      ctx.strokeStyle = ["#54dfc2", "#eb8c52", "#a996ff", "#f3da64"][
        data.filament % 4
      ];
      ctx.lineWidth = Math.max(0.75, 0.38 * scale);
      if (resin) ctx.fill("evenodd");
      else ctx.stroke();
      ctx.beginPath();
      for (const path of data.supports)
        path.forEach(([x, y], i) =>
          ctx[i ? "lineTo" : "moveTo"](360 + x * scale, 300 - y * scale),
        );
      ctx.fillStyle = ctx.strokeStyle = "#ffb458";
      if (resin) ctx.fill();
      else ctx.stroke();
    };
    worker.postMessage({
      project: reuse ? null : project,
      step,
      index: +slider.value - 1,
      infill: +$("infill").value,
      settings: {
        swaps: $("swaps").value,
        supports: $("supports").checked,
        normal: $("normal").valueAsNumber,
        bottom: $("bottom").valueAsNumber,
        base: $("base").valueAsNumber,
      },
      exportAll,
    });
  }
  for (const id of ["supports", "normal", "bottom", "base", "swaps"])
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

$("export3").onclick = () => {
  try {
    download("3mf", to3MF(project));
  } catch (e) {
    alert(e.message);
  }
};
function replaceBody(i, solid) {
  replaceShape(project.parts, i, solid);
}
function applyShape(action, opts) {
  try {
    const o = project.parts[selected];
    if (!kernel || !o) throw Error("Select a part first.");
    const result = changeShape(kernel, o, action, opts);
    if (!edit(() => replaceBody(selected, result))) return;
    $("feedback").textContent = action + " applied · Undo to revert";
  } catch (e) {
    $("feedback").textContent = e.message || "Could not edit the mesh.";
    refresh();
  }
}
$("refine").onclick = () => applyShape("refine", {});
const hint = $("hint").textContent;
$("brush").onchange = () => {
  const active = $("brush").value !== "Off";
  $("relativeDetail").disabled = !$("dynamic").checked;
  $("detail").disabled = $("dynamic").checked && $("relativeDetail").checked;
  $("gpuPreview").disabled = !gpuAvailable(
    renderer,
    $("brush").value,
    $("dynamic").checked,
  );
  $("hint").textContent = active
    ? $("brush").value + " · Drag to preview · Release to commit"
    : hint;
  renderer.domElement.style.cursor = active ? "crosshair" : "";
};
$("relativeDetail").onchange =
  $("dynamic").onchange =
  $("frontOnly").onchange =
    $("brush").onchange;
$("sculpt").ontoggle = () => {
  if (!$("sculpt").open) {
    $("brush").value = "Off";
    $("brush").onchange();
  }
};
function runMeshTask(action, options) {
  const o = project.parts[selected],
    index = selected;
  if (!o) return;
  const before = JSON.stringify(o);
  const buttons = ["hollow", "remesh", "simplify", "hull"];
  const task = new Worker("hollow.js", { type: "module" });
  for (const id of buttons) $(id).disabled = true;
  $("feedback").textContent = action + " in progress…";
  const timer = setTimeout(
    () => finish(action + " timed out. Try a coarser setting."),
    60000,
  );
  function finish(message) {
    clearTimeout(timer);
    task.terminate();
    for (const id of buttons) $(id).disabled = false;
    $("feedback").textContent = message;
  }
  task.onerror = () => finish("Mesh engine unavailable.");
  task.onmessage = ({ data }) => {
    if (data.error) return finish(data.error);
    if (project.parts[index] !== o || JSON.stringify(o) !== before)
      return finish("Part changed. Operation cancelled.");
    const applied = edit(() => replaceBody(index, data.solid));
    finish(
      applied
        ? (action === "hollow" ? "Hollowed" : action + " applied") +
            " · Inspect layers or Undo"
        : "Plate unchanged.",
    );
  };
  task.postMessage({ o, action, options });
}
$("hollow").onclick = () =>
  runMeshTask("hollow", {
    wall: $("wall").valueAsNumber,
    drain: $("drain").valueAsNumber,
  });
$("remesh").onclick = () =>
  runMeshTask("Remesh", { spacing: $("spacing").valueAsNumber });
function storedCube(key: string) {
  try {
    const values = JSON.parse(localStorage.getItem(key) || "null");
    calibration(values);
    return values;
  } catch {
    return [20, 20, 20];
  }
}
const cal = $("calibration");
$("closeCal").onclick = () => cal.close();
$("cube").onclick = () => {
  cal.close();
  add({ ...part("Box"), w: 20, d: 20, h: 20 });
  view(undefined, true);
};
$("cal").onclick = () => {
  const o = project.parts[selected],
    key = "cube-" + project.bed;
  const inputs = ["mx", "my", "mz"].map($);
  $("calTitle").textContent = project.bed + " · measured dimensions";
  const readings = storedCube(key);
  const extra = [2, 3].map((n) =>
    ["X", "Y", "Z"].map((axis) => $("cube" + n + axis)),
  );
  $("repeatCube").open = false;
  for (const el of extra.flat()) {
    el.value = "";
    el.oninput = compare;
  }
  function compare() {
    $("useMedian").disabled = true;
    try {
      const { median, spread } = repeatedCube(
        [inputs, ...extra].map((row) => row.map((el) => el.valueAsNumber)),
      );
      const format = (values) => values.map((v) => v.toFixed(2)).join(" / ");
      $("cubeRange").textContent =
        "Median XYZ · " +
        format(median) +
        " mm · Range " +
        format(spread) +
        " mm";
      $("useMedian").disabled = false;
      $("useMedian").onclick = () => {
        inputs.forEach((el, i) => (el.value = median[i]));
        extra.flat().forEach((el) => (el.value = ""));
        $("repeatCube").open = false;
        update();
      };
    } catch (e) {
      $("cubeRange").textContent = e.message;
    }
  }
  function update() {
    compare();
    $("applyCal").disabled = true;
    try {
      const values = inputs.map((i) => i.valueAsNumber);
      const ratios = calibration(values);
      $("factors").textContent =
        "Scale XYZ   " +
        ratios.map((v) => (100 * v).toFixed(2) + "%").join("   ");
      localStorage.setItem(key, JSON.stringify(values));
      if (!o || o.feature || o.roll || o.pitch || o.angle % 360 !== 0)
        throw Error("Select an unrotated part to apply these factors.");
      $("applyCal").disabled = false;
      $("applyCal").onclick = () => {
        const changed = {
          ...o,
          w: o.w * ratios[0],
          d: o.d * ratios[1],
          h: o.h * ratios[2],
        };
        if (
          !valid({
            ...project,
            parts: project.parts.map((p) => (p === o ? changed : p)),
          })
        )
          return alert("Calibration exceeds design limits.");
        edit(() => replaceBody(selected, changed));
        cal.close();
      };
    } catch (e) {
      $("factors").textContent = e.message;
    }
  }
  inputs.forEach((input, i) => {
    input.value = readings[i];
    input.oninput = update;
  });
  update();
  cal.showModal();
};
const prod = $("production"),
  bridge = (window as any).production;
let running = false;
prod.oncancel = (e) => {
  if (running) e.preventDefault();
};
$("closeProd").onclick = () => prod.close();
$("make").onclick = () => {
  const machine = machines[project.bed],
    resin = beds[project.bed][3] === "Resin";
  const colors = [...new Set<string>(project.parts.map((o) => o.color))];
  const count = machine?.tools || 1;
  const routes = $("routes"),
    prices = $("prices");
  routes.replaceChildren();
  prices.replaceChildren();
  $("prodTitle").textContent = project.bed + " · Production";
  $("towerWidth").parentElement.hidden = count === 1;
  $("density").parentElement.hidden = resin;
  $("saveJob").hidden = $("native").hidden = !machine;
  $("prodHelp").textContent = machine
    ? "Built-in PrusaSlicer 2.9.8 · Select your trusted printer INI. Overrides apply to this job only. Check temperatures and purging in the profile. Review G-code in an independent viewer before use."
    : slaMachines[project.bed]
      ? "Use Native resin export to slice a printer archive. This panel estimates model cost."
      : "Cost estimate only for this printer. Use a matching manufacturer slicer for machine output.";
  const assignments = colors.map((color, i) => {
    const label = document.createElement("label"),
      sel = document.createElement("select"),
      dot = document.createElement("i");
    dot.style.background = color;
    for (let j = 1; j <= count; j++)
      sel.add(new Option(resin ? "Resin" : "Tool " + j, String(j)));
    if (i >= count && machine) sel.add(new Option("Choose shared tool", "0"));
    sel.value = String(i >= count && machine ? 0 : (i % count) + 1);
    label.append(dot, color, sel);
    routes.append(label);
    return sel;
  });
  const inputs = Array.from({ length: count }, (_, i) => {
    const label = document.createElement("label"),
      input = document.createElement("input");
    label.textContent = resin
      ? "Resin · ₹/litre"
      : "Tool " + (i + 1) + " · ₹/kg";
    input.type = "number";
    input.min = "0";
    input.value = localStorage.getItem("rate-" + project.bed + i) || "1200";
    label.append(input);
    prices.append(label);
    return input;
  });
  const map = $("planMap"),
    ctx = map.getContext("2d");
  const scaleJob = $("scaleJob"),
    measurements = ["jobX", "jobY", "jobZ"].map($);
  $("jobCalibration").hidden = !machine;
  scaleJob.checked = false;
  const savedCube = storedCube("cube-" + project.bed);
  measurements.forEach((input, i) => (input.value = savedCube[i]));
  function drawFootprints(tower, boxes, parts) {
    const [w, d] = beds[project.bed],
      s = Math.min(560 / w, 250 / d);
    map.hidden = false;
    ctx.setTransform(s, 0, 0, -s, (600 - w * s) / 2, (280 + d * s) / 2);
    ctx.fillStyle = "#29343e";
    ctx.fillRect(0, 0, w, d);
    ctx.strokeStyle = "#516270";
    ctx.lineWidth = 1 / s;
    for (let i = 0; i < w; i += 25)
      for (let j = 0; j < d; j += 25)
        ctx.strokeRect(i, j, Math.min(25, w - i), Math.min(25, d - j));
    boxes.forEach(({ min, max }, i) => {
      ctx.fillStyle = parts[i].color;
      ctx.fillRect(min.x + w / 2, min.y + d / 2, max.x - min.x, max.y - min.y);
    });
    if (tower) {
      ctx.fillStyle = "#ffaf4877";
      ctx.fillRect(tower.x, tower.y, tower.width, 70);
      ctx.strokeStyle = "#ffbb60";
      ctx.lineWidth = 2 / s;
      ctx.strokeRect(tower.x, tower.y, tower.width, 70);
    }
  }
  const volumes = objects.children.map(
    (o) => viewCache.metrics(o.geometry).volume / 1000,
  );
  $("process").hidden = !machine;
  const processFields = Array.from(
    $("process").querySelectorAll("[name]"),
  ) as HTMLInputElement[];
  processFields.forEach((el) => (el.value = ""));
  let chosenBase: number | undefined;
  const headEnable = $("headEnable"),
    headRadius = $("headRadius"),
    headHeight = $("headHeight");
  headEnable.checked = false;
  headRadius.value = headHeight.value = "";
  const trialControls = [
    "flowEnable",
    "flowTool",
    "flowDelta",
    "flowTile",
    "trialKind",
    "tempLow",
    "tempHigh",
    "pressureStep",
  ].map($);
  const [flowEnable, flowTool, flowDelta, flowTile, trialKind] = trialControls;
  trialKind.value = "flow";
  $("pressureOption").hidden = $("pressureOption").disabled =
    project.bed !== "Prusa MK4S";
  $("pressureStep").value = "0.005";
  $("tempLow").value = $("tempHigh").value = "";
  $("flowSetup").hidden = !machine;
  flowEnable.checked = false;
  flowTile.checked = true;
  flowTool.replaceChildren(
    ...Array.from(
      { length: count },
      (_, i) => new Option("Tool " + (i + 1), String(i + 1)),
    ),
  );
  flowDelta.value = "0";
  $("flowHistory").replaceChildren();
  const controls = [
    ...trialControls,
    headEnable,
    headRadius,
    headHeight,
    ...processFields,
    scaleJob,
    ...measurements,
    ...assignments,
    ...inputs,
    $("towerWidth"),
    $("density"),
  ];
  function update() {
    map.hidden = true;
    ctx.resetTransform();
    ctx.clearRect(0, 0, map.width, map.height);
    $("transfer").hidden = true;
    $("pathOpen").hidden = true;
    $("pathOpen").onclick = null;
    $("saveJob").disabled = $("native").disabled = true;
    $("jobStatus").textContent =
      $("cost").textContent =
      $("planning").textContent =
        "";
    try {
      const tuning = machine && flowEnable.checked;
      const temperature = tuning && trialKind.value === "temperature";
      const pressure = tuning && trialKind.value === "pressure";
      const towerMode = pressure || temperature;
      $("pressureRange").hidden = !pressure;
      processFields.find(
        (el) => el.name === "perimeters",
      ).parentElement.hidden = !!pressure;
      const tile = tuning && (towerMode || flowTile.checked);
      $("tempRange").hidden = !temperature;
      $("tempPlan").replaceChildren();
      $("flowHistory").hidden = !!towerMode;
      flowDelta.parentElement.hidden = !!towerMode;
      flowTile.parentElement.hidden = !!towerMode;
      processFields.find(
        (el) => el.name === "layer_height",
      ).parentElement.hidden = !!towerMode;
      const retract = trialKind.value === "retract";
      flowDelta.step = retract ? "0.05" : "0.5";
      flowDelta.min = retract ? "-0.3" : "-5";
      flowDelta.max = retract ? "0.3" : "5";
      $("deltaLabel").textContent = retract ? "Change · mm" : "Change · %";
      $("testShape").textContent = retract
        ? "Test only · Two 12 mm posts"
        : "Test tile only · 30 × 30 × 2 mm";
      const flowTrial = tuning
        ? {
            tool: +flowTool.value,
            ...(pressure
              ? { kind: "pressure", step: +$("pressureStep").value }
              : temperature
                ? {
                    kind: "temperature",
                    low: $("tempLow").valueAsNumber,
                    high: $("tempHigh").valueAsNumber,
                  }
                : retract
                  ? { kind: "retract", delta: flowDelta.valueAsNumber }
                  : { percent: flowDelta.valueAsNumber }),
            tile,
            ...(chosenBase === undefined ? {} : { expectedBase: chosenBase }),
          }
        : undefined;
      $("flowFields").hidden = !tuning;
      $("supportOptions").hidden = !!tile;
      for (const field of processFields)
        if (
          [
            "top_solid_layers",
            "bottom_solid_layers",
            "fill_density",
            "fill_pattern",
            "support_material",
          ].includes(field.name)
        )
          field.parentElement.hidden = !!tile;
      $("routes").parentElement.querySelector("h3").textContent = tile
        ? "Plate tools · inactive during test"
        : "Body colour and tool";
      $("routes").hidden = !!tile;
      $("towerWidth").parentElement.hidden = !!tile || count === 1;
      $("flowAdvice").textContent = tile
        ? "Slice one tile per trial. Start at 0%, then compare ±2%. Four top layers, three bottom layers, 20% infill and no supports. Use the same profile."
        : "Applies to the current plate. The selected tool’s profile multiplier changes for this slice only.";
      if (retract)
        $("flowAdvice").textContent = tile
          ? "Start at 0 mm change. Compare stringing across the 22 mm gap. Adjust by ±0.05 mm using the same profile."
          : "Changes retraction for the selected tool on this plate. Speed and firmware stay unchanged.";
      if (temperature)
        $("flowAdvice").textContent =
          "Tower only · 0.2 mm layers. Enter targets approved for both filament and printer. The 2 mm base uses profile settings. Changes do not wait for cooling.";
      if (pressure)
        $("flowAdvice").textContent =
          "MK4S with M572 firmware only. Compare corners across three 6 mm bands below, at and above the startup value. Layer 101 restores it. If interrupted, reset manually before printing again.";
      $("native").textContent = pressure
        ? "Slice pressure tower"
        : temperature
          ? "Slice temperature tower"
          : tile
            ? retract
              ? "Slice retraction posts"
              : "Slice test tile"
            : "Slice with PrusaSlicer";
      $("jobCalibration").hidden = !machine || tile;
      const enabled = machine && !tile && scaleJob.checked;
      $("jobMeasurements").hidden = !enabled;
      $("jobFactors").textContent = "";
      $("headFields").hidden = !machine || !headEnable.checked;
      const head =
        machine && headEnable.checked
          ? headEnvelope({
              radius: headRadius.valueAsNumber,
              height: headHeight.valueAsNumber,
            })
          : undefined;
      const cubeReadings = enabled
        ? measurements.map((input) => input.valueAsNumber)
        : undefined;
      const factors = enabled ? calibration(cubeReadings) : [1, 1, 1];
      const volumeScale = factors.reduce((v, n) => v * n, 1);
      if (enabled)
        $("jobFactors").textContent =
          "20 mm cube · XYZ " +
          factors.map((n) => (100 * n).toFixed(3) + "%").join(" / ") +
          "\nScales sizes and positions about the bed centre. Use one material and profile. Skip if already compensated.";
      const rates = inputs.map((n) => n.valueAsNumber),
        density = resin ? 1 : $("density").valueAsNumber;
      if (
        !(density > 0 && density < 30) ||
        rates.some((v) => !Number.isFinite(v) || v < 0 || v > 1e7)
      )
        throw Error("Check prices and density.");
      const slots = Object.fromEntries(
        colors.map((c, i) => [c, +assignments[i].value]),
      );
      const width = $("towerWidth").valueAsNumber;
      if (!tile && Object.values(slots).includes(0))
        throw Error(
          "More colours than tools. Choose which colours share a tool.",
        );
      if (temperature) {
        for (const [i, band] of temperatureBands(flowTrial)
          .reverse()
          .entries()) {
          const row = document.createElement("span");
          row.textContent =
            ["Top", "Middle", "Bottom"][i] +
            " · " +
            band.target +
            " °C · " +
            (22 - 10 * i) +
            "–" +
            (32 - 10 * i) +
            " mm";
          $("tempPlan").append(row);
        }
      }
      const target = flowJob(project, slots, flowTrial, count);
      const estimate = tile
        ? ((towerMode || retract
            ? target.project.parts.reduce(
                (sum, p) => sum + measures(mesh(p).geometry).volume / 1000,
                0,
              )
            : 1.8) *
            density *
            rates[flowTrial.tool - 1]) /
          1000
        : volumes.reduce(
            (n, v, i) =>
              n +
              (v * density * rates[slots[project.parts[i].color] - 1]) / 1000,
            0,
          );
      $("cost").textContent =
        "Solid estimate ₹" +
        (estimate * volumeScale).toFixed(2) +
        "\nExcludes infill adjustments, supports and purge.";
      if (!machine) return;
      const supportTools =
        tile ||
        processFields.find((el) => el.name === "support_material").value === "0"
          ? []
          : processFields
              .filter(
                (el) =>
                  [
                    "support_material_extruder",
                    "support_material_interface_extruder",
                  ].includes(el.name) &&
                  el.value &&
                  +el.value !== 0,
              )
              .map((el) => +el.value);
      const { tower, boxes } = planPlate(
        target.project,
        target.slots,
        width,
        cubeReadings,
        supportTools,
      );
      drawFootprints(tower, boxes, target.project.parts);
      $("planning").textContent = tower
        ? "Amber reserve · Auto wipe tower · X " +
          tower.x +
          " Y " +
          tower.y +
          " mm · " +
          tower.width +
          " mm wide. Confirm depth and clearance in slicer."
        : tile
          ? (pressure
              ? "Pressure tower · Tool "
              : temperature
                ? "Temperature tower · Tool "
                : retract
                  ? "Retraction posts · Tool "
                  : "Test tile only · Tool ") +
            flowTrial.tool +
            " · Design excluded"
          : "Single tool · no tower";
      if (!bridge) {
        $("jobStatus").textContent =
          "Native slicing requires the Windows application.";
        return;
      }
      $("native").disabled = false;
      $("native").onclick = async () => {
        $("transfer").hidden = true;
        $("pathOpen").hidden = true;
        $("pathOpen").onclick = null;
        running = true;
        for (const el of [
          ...controls,
          $("native"),
          $("closeProd"),
          $("saveJob"),
        ])
          el.disabled = true;
        $("jobStatus").textContent = "Preparing slice…";
        try {
          const { report: r, error } = await bridge.slice({
            project,
            slots,
            ...(flowTrial ? { flowTrial } : {}),
            ...(head ? { head } : {}),
            ...(cubeReadings ? { cubeReadings } : {}),
            width,
            rates,
            settings: Object.fromEntries(
              processFields
                .filter((el) => !tile || !el.closest("#supportOptions"))
                .map((el) => [
                  el.name,
                  el.type === "number" && el.value !== ""
                    ? el.valueAsNumber
                    : el.value,
                ]),
            ),
          });
          if (error) throw Error(error);
          $("cost").textContent =
            (head
              ? "Head R " +
                head.radius +
                " · underside +" +
                head.height +
                " mm\n"
              : "") +
            "Sliced material ₹" +
            r.total.toFixed(2) +
            "\n" +
            r.grams
              .map(
                (g, i) =>
                  "Tool " +
                  (i + 1) +
                  " · " +
                  g +
                  " g · ₹" +
                  r.costs[i].toFixed(2),
              )
              .join("\n") +
            (r.tower
              ? "\nTower included · " + r.purge + " g\n"
              : "\nNo purge tower\n") +
            r.changes +
            " tool changes · " +
            r.time +
            "\nLayer height " +
            r.layer +
            " mm" +
            (r.layers ? " · " + r.layers + " layers" : "") +
            (r.process ? "\n" + r.process : "");
          $("jobStatus").textContent =
            r.warnings.join("\n") ||
            "Slice complete. Check tool motion, purge and temperatures.";
          if (r.flowTrial) {
            const f = r.flowTrial;
            const note =
              f.kind === "pressure"
                ? "Pressure advance · MK4S" +
                  f.bands
                    .map(
                      (b) =>
                        "\n" +
                        b.value +
                        " s · layers " +
                        b.first +
                        "–" +
                        b.last +
                        " · line " +
                        b.line,
                    )
                    .join("") +
                  "\nRestore " +
                  f.base +
                  " s · layer 101 · line " +
                  f.restoreLine
                : f.kind === "temperature"
                  ? "Temperature tower · Tool " +
                    f.tool +
                    "\n" +
                    f.bands
                      .map(
                        (b, i) =>
                          ["Bottom", "Middle", "Top"][i] +
                          " · " +
                          b.target +
                          " °C · layers " +
                          b.first +
                          "–" +
                          b.last +
                          " · line " +
                          b.line,
                      )
                      .join("\n")
                  : f.kind === "retract"
                    ? (f.tile ? "Posts" : "Plate") +
                      " · Tool " +
                      f.tool +
                      " · " +
                      f.source +
                      " " +
                      f.base +
                      " → " +
                      f.adjusted +
                      " mm"
                    : (f.tile ? "Tile" : "Plate") +
                      " · Tool " +
                      f.tool +
                      " · " +
                      (f.percent > 0 ? "+" : "") +
                      f.percent +
                      "% · " +
                      f.base +
                      " → " +
                      f.adjusted;
            $("cost").textContent += "\n" + note;
            if (f.retractions)
              $("cost").textContent +=
                "\nRetractions · " +
                f.retractions.matched +
                " matched · " +
                f.retractions.other +
                " other distances";
            if (f.tile && f.kind !== "pressure" && f.kind !== "temperature") {
              const row = document.createElement("div");
              row.textContent = note + " · " + r.grams[f.tool - 1] + " g";
              const use = document.createElement("button");
              use.textContent = "Use on plate";
              use.onclick = () => {
                if (running) return;
                flowTool.value = String(f.tool);
                trialKind.value = f.kind ?? "flow";
                flowDelta.value = String(f.delta ?? f.percent);
                flowTile.checked = false;
                chosenBase = f.base;
                update();
              };
              row.append(use);
              const history = $("flowHistory");
              history.prepend(row);
              if (history.children.length > 6)
                history.lastElementChild.remove();
            }
          }
          if (r.compensation)
            $("cost").textContent +=
              "\nCube correction XYZ " +
              r.compensation.factors
                .map((n) => (n * 100).toFixed(3) + "%")
                .join(" / ");
          $("saveJob").disabled = false;
          const blocks = r.path?.uploadBlocks;
          $("transfer").hidden =
            !bridge.network || !Array.isArray(blocks) || blocks.length > 0;
          if (blocks?.length)
            $("jobStatus").textContent =
              "Upload held · " +
              blocks.join(" · ") +
              "\nCheck the flagged G-code and slice again. Save only for offline review.\n" +
              r.warnings.join("\n");
          if (r.path?.heaters?.length)
            $("jobStatus").textContent +=
              "\nHeaters · peak → final target\n" +
              r.path.heaters
                .map(
                  (h) =>
                    h.heater +
                    " · " +
                    h.peak +
                    " → " +
                    h.target +
                    " °C · " +
                    h.command +
                    " line " +
                    h.line,
                )
                .join("\n");
          if (bridge.layer && r.path) {
            $("pathOpen").hidden = false;
            $("pathOpen").onclick = () =>
              showReview(bridge, r, beds[project.bed], download);
          }
        } catch (e) {
          $("jobStatus").textContent = e.message;
        } finally {
          running = false;
          for (const el of [...controls, $("native"), $("closeProd")])
            el.disabled = false;
        }
      };
    } catch (e) {
      $("jobStatus").textContent = e.message;
    }
  }
  controls.forEach(
    (c) =>
      (c.oninput = () => {
        if (c === trialKind) flowDelta.value = "0";
        if (trialControls.includes(c)) chosenBase = undefined;
        update();
      }),
  );
  inputs.forEach(
    (n, i) =>
      (n.onchange = () => {
        if (n.valueAsNumber >= 0)
          localStorage.setItem("rate-" + project.bed + i, n.value);
      }),
  );
  $("saveJob").onclick = async () => {
    try {
      if (await bridge.save()) $("jobStatus").textContent += "\nG-code saved.";
    } catch (e) {
      alert(e.message);
    }
  };
  update();
  prod.showModal();
};
const openFeature = featureEditor(
  () => kernel,
  (solid, source) => {
    if (source) {
      if (project.parts[selected] !== source) {
        alert("Selection changed. Reopen the feature.");
        return false;
      }
      edit(() => replaceBody(selected, solid));
    } else {
      if (project.parts.length >= 50) {
        alert("50 parts per plate.");
        return false;
      }
      add(solid);
    }
    view(undefined, true);
    return project.parts[selected] === solid;
  },
);
for (const id of ["Sketch", "Sweep", "Loft", "Fillet"])
  $(id).onclick = () => {
    const o = project.parts[selected];
    openFeature(
      id,
      id === "Fillet" && (o?.kind === "Box" || o?.feature?.type === "Fillet")
        ? o
        : null,
    );
  };
for (const id of ["edges", "gridToggle"])
  $(id).onclick = () => {
    $(id).classList.toggle("active");
    refresh();
  };
$("checkAssembly").onclick = () =>
  reviewAssembly(project.parts, objects.children, download);
$("assembly").onclick = () => {
  const current = project.parts[selected],
    fixed = $("fixed");
  $("joints").replaceChildren();
  const root = project.parts.find((p) => p.group === current.group && p.links);
  const target = $("loopTarget"),
    driver = $("driverGap");
  target.replaceChildren();
  driver.replaceChildren();
  $("loopPanel").hidden = !root;
  $("minimumHelp").hidden = !root?.links.some(adjustable);
  if (root) {
    project.parts.forEach((p, i) => {
      if (i !== selected && p.group === current.group)
        target.add(new Option("Component " + (i + 1), String(i)));
    });
    target.onchange = () =>
      ($("loopLength").value = +center(current)
        .distanceTo(center(project.parts[+target.value]))
        .toFixed(6));
    target.onchange();
    $("closeLoop").onclick = () => {
      try {
        const next = structuredClone(project);
        addLoop(
          next.parts,
          selected,
          +target.value,
          +driver.value,
          $("loopLength").valueAsNumber,
        );
        $("join").close();
        propose(next, false, true);
      } catch (e) {
        alert(e.message);
      }
    };
  }
  for (const link of root?.links || []) {
    const number = (id) => project.parts.findIndex((p) => p.uid === id) + 1;
    function changeLink(key, value) {
      const next = structuredClone(project);
      next.parts[project.parts.indexOf(root)].links[root.links.indexOf(link)][
        key
      ] = value;
      $("join").close();
      propose(next, false, true);
    }
    const row = document.createElement("div");
    row.className = "jointRow";
    const fields = document.createElement("section");
    const control = (name, input) => {
      const label = document.createElement("label");
      label.append(name, input);
      fields.append(label);
    };
    row.textContent =
      number(link.a) + " → " + number(link.b) + " · " + link.mode;
    if (link.mode === "Loop") {
      const value = document.createElement("input"),
        remove = document.createElement("button");
      value.type = "number";
      value.step = "any";
      value.value = link.distance;
      value.onchange = () => {
        changeLink("distance", value.valueAsNumber);
      };
      remove.textContent = "Remove loop";
      remove.onclick = () => {
        edit(() => root.links.splice(root.links.indexOf(link), 1));
        $("join").close();
      };
      control("Distance · mm", value);
      fields.append(remove);
      row.append(fields);
      $("joints").append(row);
      continue;
    }
    if (adjustable(link)) {
      driver.add(new Option(row.textContent, String(root.links.indexOf(link))));
      const field = document.createElement("input");
      field.type = "number";
      field.step = ".1";
      field.setAttribute(
        "aria-label",
        "Mate clearance " + number(link.a) + " to " + number(link.b),
      );
      field.value = +link.gap.toFixed(5);
      field.disabled = root.links.some(
        (l) =>
          l.mode === "Loop" && l.driverA === link.a && l.driverB === link.b,
      );
      if (field.disabled) row.append(" · Driven");
      field.onchange = () => {
        const gap = field.valueAsNumber;
        if (!Number.isFinite(gap) || Math.abs(gap) > 1000) {
          field.value = +link.gap.toFixed(5);
          return;
        }
        changeLink("gap", gap);
      };
      control("Gap · mm", field);
      const limit = document.createElement("input");
      limit.type = "number";
      limit.min = "0";
      limit.max = "1000";
      limit.step = "any";
      limit.placeholder = "No limit";
      limit.value = link.minGap === undefined ? "" : String(link.minGap);
      limit.setAttribute(
        "aria-label",
        "Minimum clearance " + number(link.a) + " to " + number(link.b),
      );
      limit.onchange = () => {
        if (!limit.validity.valid) {
          limit.reportValidity();
          return;
        }
        edit(() => {
          if (limit.value === "") delete link.minGap;
          else link.minGap = limit.valueAsNumber;
        });
        $("join").close();
      };
      control("Minimum · mm", limit);
    }
    const turn = document.createElement("input");
    turn.type = "number";
    turn.step = "any";
    turn.setAttribute(
      "aria-label",
      "Relative rotation " + number(link.a) + " to " + number(link.b),
    );
    turn.value = String(
      link.turn ??
        project.parts[number(link.a) - 1].angle -
          project.parts[number(link.b) - 1].angle,
    );
    turn.onchange = () => {
      const angle = turn.valueAsNumber;
      if (!Number.isFinite(angle) || Math.abs(angle) > 360) {
        turn.value = String(link.turn ?? 0);
        return;
      }
      changeLink("turn", angle);
    };
    control(link.mode === "Surface" ? "Twist °" : "Z rotation °", turn);
    row.append(fields);
    $("joints").append(row);
    if (link.mode === "Surface") continue;
    const tilts = document.createElement("section");
    for (const [key, title] of [
      ["roll", "Relative X"],
      ["pitch", "Relative Y"],
    ]) {
      const label = document.createElement("label"),
        input = document.createElement("input");
      label.textContent = title + " °";
      input.type = "number";
      input.step = "any";
      input.value = link[key] ?? 0;
      input.onchange = () => {
        const v = input.valueAsNumber;
        if (!Number.isFinite(v) || Math.abs(v) > 360) {
          input.value = link[key] ?? 0;
          return;
        }
        changeLink(key, v);
      };
      label.append(input);
      tilts.append(label);
    }
    $("joints").append(tilts);
  }
  $("closeLoop").disabled = !driver.options.length;
  fixed.replaceChildren();
  project.parts.forEach((o, i) => {
    if (i !== selected && (!current.group || current.group !== o.group))
      fixed.add(
        new Option((o.feature?.type || o.kind) + " " + (i + 1), String(i)),
      );
  });
  $("joining").textContent =
    "Moving " +
    (current.feature?.type || current.kind) +
    " " +
    (selected + 1) +
    (current.group ? " · Assembly " + current.group : "");
  $("mate").disabled = fixed.disabled = !fixed.options.length;
  $("split").disabled = !current.group;
  $("joinControls").hidden = $("mate").hidden = !fixed.options.length;
  $("loopPanel").open = false;
  $("gap").value = 0;
  $("relation").onchange = () =>
    ($("offsetLabel").hidden = ![
      "Side",
      "Left",
      "Front",
      "Back",
      "Stack",
      "Below",
      "Surface",
    ].includes($("relation").value));
  $("relation").onchange();
  $("join").showModal();
};
$("cancelJoin").onclick = () => $("join").close();
$("mate").onclick = () => {
  if ($("relation").value === "Surface") {
    const gap = $("gap").valueAsNumber;
    if (!Number.isFinite(gap) || Math.abs(gap) > 1000)
      return alert("Check surface clearance.");
    $("join").close();
    $("brush").value = "Off";
    $("brush").onchange();
    picking = { a: selected, b: +$("fixed").value, gap, picks: [] };
    viewport.style.cursor = "crosshair";
    $("hint").textContent =
      "Pick moving surface on component " + (selected + 1) + " · Esc cancels";
    return;
  }
  try {
    const next = structuredClone(project);
    mate(
      next.parts,
      selected,
      +$("fixed").value,
      $("relation").value,
      $("gap").valueAsNumber,
    );
    if (!valid(next)) throw Error("Assembly exceeds coordinate limits.");
    $("join").close();
    propose(next, true, true);
  } catch (e) {
    alert(e.message);
  }
};
$("split").onclick = () => {
  const group = project.parts[selected].group;
  edit(() => {
    for (const p of project.parts) if (p.group === group) ungroup(p);
  });
  $("join").close();
};
autosave = await recoveryPanel({
  decode(value) {
    const data = JSON.parse(value);
    if (!valid(data)) throw Error("Invalid project");
    rebuild(data.parts);
    return data;
  },
  restore(data, startup = false) {
    if (startup) {
      project = data;
      selected = 0;
      return true;
    }
    const ok = edit(() => {
      project = data;
      selected = 0;
    });
    if (ok) view();
    return ok;
  },
  download,
});
document.body.inert = false;
refresh();
view();

$("roundEdges").onclick = () => roundEdges(false);
$("meshRound").onclick = () => roundEdges(true);
function roundEdges(direct) {
  $("roundTitle").textContent = direct
    ? "Mesh fillet · Inside and outside"
    : "Edge fillet";
  const dialog = $("roundDialog"),
    host = $("edgeView"),
    msg = $("edgeMessage"),
    apply = $("roundApply");
  const source = project.parts[selected];
  if (!source) return;
  const g = objects.children[selected].geometry;
  const job =
    !direct && source.feature
      ? { feature: source.feature }
      : { points: (g.index ? g.toNonIndexed() : g).attributes.position.array };
  const worker = new Worker(direct ? "hollow.js" : "cad-engine.js", {
    type: "module",
  });
  const chosen = new Set<number>();
  const lines = new T.Group(),
    cam = new T.PerspectiveCamera(38, 1, 0.01, 100000);
  const display = new T.WebGLRenderer({ alpha: true, antialias: true });
  const canvas = display.domElement;
  host.replaceChildren(canvas);
  dialog.showModal();
  display.setSize(host.clientWidth, host.clientHeight);
  cam.aspect = host.clientWidth / host.clientHeight;
  cam.updateProjectionMatrix();
  cam.up.set(0, 0, 1);
  const orbit = new OrbitControls(cam, canvas);
  orbit.enablePan = false;
  const comparison = filletPreview(
    g,
    lines,
    display,
    cam,
    project,
    selected,
    objects.children,
    viewCache.metrics,
  );
  const preview = $("roundPreview");
  apply.textContent = "Apply to mesh";
  $("filletViews").inert = true;
  let previewing = false;
  const render = comparison.render;
  orbit.addEventListener("change", render);
  let timeout;
  let busy = false;
  let inside: boolean[] = [];
  let rims = [],
    rimOf = [];
  let corners: number[][] = [];
  const selectCorners = $("selectCorners");
  selectCorners.hidden = true;
  const transition = $("cornerTransition");
  transition.checked = false;
  $("transitionRow").hidden = true;
  transition.onchange = () => {
    if (!busy) paint();
  };
  const filter = $("edgeFilter");
  filter.hidden = !direct;
  filter.value = "all";
  filter.disabled = true;
  const list = $("edgeList");
  list.replaceChildren();
  function setBusy(value) {
    busy = value;
    for (const el of [
      $("edgeRadius"),
      $("variable"),
      transition,
      filter,
      selectCorners,
      $("resetEdges"),
      list,
    ])
      el.inert = value;
    preview.disabled = apply.disabled = value || !chosen.size;
  }
  function fail(message) {
    setBusy(false);
    clearTimeout(timeout);
    msg.textContent = message;
  }
  function run(data) {
    setBusy(true);
    msg.textContent = "Building geometry…";
    timeout = setTimeout(() => {
      worker.terminate();
      fail("Operation timed out. Close and retry with a simpler body.");
      preview.disabled = apply.disabled = true;
    }, 120000);
    worker.postMessage({ edgeJob: data });
  }
  dialog.onclose = () => {
    clearTimeout(timeout);
    worker.terminate();
    setBusy(false);
    preview.onclick = apply.onclick = null;
    comparison.dispose();
    $("resetEdges").onclick = null;
    list.replaceChildren();
    $("edgeSizes").replaceChildren();
    filter.onchange = null;
    selectCorners.onclick = null;
    transition.onchange = null;
    $("edgeRadius").oninput = null;
    orbit.dispose();
    clear(lines);
    display.dispose();
    display.forceContextLoss();
    canvas.remove();
  };
  $("roundClose").onclick = () => dialog.close();
  let batch,
    edgeCount = 0;
  // Batch straight mesh segments in one draw call. Page the list separately.
  function showEdges(items, offset = 0) {
    list.replaceChildren();
    list.scrollTop = 0;
    const pageButton = (label, start) => {
      const b = document.createElement("button");
      b.textContent = label;
      b.onclick = () => showEdges(items, start);
      list.append(b);
    };
    if (offset) pageButton("Previous 200", offset - 200);
    items.slice(offset, offset + 200).forEach(({ line, id }) => {
      const i = id,
        b = document.createElement("button");
      const length = line
        .slice(1)
        .reduce(
          (sum, p, n) =>
            sum + new T.Vector3(...p).distanceTo(new T.Vector3(...line[n])),
          0,
        );
      b.textContent = "Edge " + (i + 1) + "  ·  " + length.toFixed(2) + " mm";
      if (direct) {
        b.dataset.side = inside[i] ? "inside" : "outside";
        b.textContent =
          (inside[i] ? "Inside " : "Outside ") +
          (i + 1) +
          " · " +
          length.toFixed(2) +
          " mm";
      }
      const rim = rims[i - edgeCount];
      if (rim) {
        b.dataset.side = "rim";
        b.textContent =
          (rim.bore ? "Bore " : "Rim ") +
          (i - edgeCount + 1) +
          " · Ø" +
          (rim.radius * 2).toFixed(2) +
          " mm";
        const position = document.createElement("div");
        position.className = "rimPosition";
        position.textContent =
          "XYZ  " + rim.center.map((v) => Number(v.toFixed(2))).join(" / ");
        position.title = "Centre in local coordinates (mm)";
        position.textContent +=
          " · Start " + rim.start.map((v) => Number(v.toFixed(2))).join(" / ");
        b.append(position);
      }
      b.dataset.edge = i;
      b.setAttribute("aria-pressed", String(chosen.has(i)));
      b.onclick = () => toggle(i);
      list.append(b);
    });
    if (offset + 200 < items.length) pageButton("Next edges", offset + 200);
  }
  const radii = {};
  $("edgeSizes").replaceChildren();
  $("variable").open = false;
  function toggle(i) {
    if (busy) return;
    if (chosen.has(i)) chosen.delete(i);
    else {
      const rim = rims[i - edgeCount];
      if (rim) for (const member of rim.members) chosen.delete(member);
      else if (rimOf[i] !== undefined) chosen.delete(rimOf[i]);
      chosen.add(i);
    }
    paint();
  }
  function revisedRadius() {
    preview.disabled = busy || !chosen.size;
    apply.textContent = "Apply to mesh";
    comparison.reset();
    if (!busy && chosen.size)
      msg.textContent = "Radius changed · Apply to check clearance";
  }
  $("edgeRadius").oninput = revisedRadius;
  function paint(invalidate = true) {
    if (invalidate) {
      comparison.reset();
      apply.textContent = "Apply to mesh";
    }
    $("edgeSizes").replaceChildren();
    for (const i of chosen) {
      const row = document.createElement("section");
      const rim = rims[i - edgeCount];
      if (rim) row.append((rim.bore ? "Bore " : "Rim ") + (i - edgeCount + 1));
      else
        row.append(
          (direct ? (inside[i] ? "Inside " : "Outside ") : "Edge ") + (i + 1),
        );
      for (const k of [0, 1]) {
        const field = document.createElement("input");
        field.type = "number";
        field.step = ".1";
        field.placeholder = rim
          ? k
            ? "Opposite"
            : "Radius"
          : k
            ? "End"
            : "Start";
        field.setAttribute(
          "aria-label",
          (rim ? row.firstChild.textContent : "Edge " + (i + 1)) +
            " " +
            field.placeholder,
        );
        field.value = radii[i]?.[k] ?? "";
        field.oninput = () => {
          revisedRadius();
          radii[i] ??= [];
          radii[i][k] = field.value === "" ? undefined : field.valueAsNumber;
        };
        row.append(field);
      }
      $("edgeSizes").append(row);
    }

    list
      .querySelectorAll("[data-edge]")
      .forEach((el) =>
        el.setAttribute("aria-pressed", String(chosen.has(+el.dataset.edge))),
      );
    if (batch) {
      const color = new T.Color(),
        attr = batch.geometry.attributes.color;
      for (let i = 0; i < edgeCount; i++) {
        color.set(
          chosen.has(i) || chosen.has(rimOf[i])
            ? 0xffb348
            : filter.value === "rims"
              ? rimOf[i] === undefined
                ? 0x374550
                : 0x60d9e2
              : inside[i]
                ? 0xd2a4ff
                : 0x60d9e2,
        );
        color.toArray(attr.array, i * 6);
        color.toArray(attr.array, i * 6 + 3);
      }
      attr.needsUpdate = true;
    } else
      lines.children.forEach((l, i) =>
        l.material.color.set(chosen.has(i) ? 0xffb348 : 0x60d9e2),
      );
    msg.textContent = rims.length
      ? chosen.size +
        (filter.value === "rims"
          ? " selected · Click a full loop · One radius per loop · XYZ in local mm"
          : " selected · Click a segment · Switch to Circular edges for whole loops")
      : chosen.size +
        " of " +
        edgeCount +
        " edges selected · Click to toggle · Drag to orbit · Scroll to zoom";
    const blends = corners.filter((ids) =>
      ids.every((i) => chosen.has(i)),
    ).length;
    $("transitionRow").hidden = !blends;
    if (blends)
      msg.textContent =
        chosen.size +
        " edges selected · " +
        blends +
        " spherical corner" +
        (blends === 1 ? "" : "s") +
        (transition.checked
          ? " · Allow up to two corner radii of space per end"
          : " · Use the same constant radius at each junction");
    apply.disabled = !chosen.size;
    preview.disabled = !chosen.size || !!comparison.solid;
    render();
  }
  selectCorners.onclick = () => {
    if (busy) return;
    for (const ids of corners)
      for (const id of ids) {
        if (rimOf[id] !== undefined) chosen.delete(rimOf[id]);
        chosen.add(id);
      }
    paint();
  };
  $("resetEdges").onclick = () => {
    if (busy) return;
    chosen.clear();
    for (const i of Object.keys(radii)) delete radii[i];
    paint();
  };
  let start;
  canvas.onpointerdown = (e) => (start = [e.clientX, e.clientY]);
  canvas.onclick = (e) => {
    if (!comparison.picking || busy) return;
    if (!start || Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 4)
      return;
    const ray = new T.Raycaster();
    ray.params.Line.threshold = (cam.position.length() * 5) / host.clientHeight;
    ray.setFromCamera(
      new T.Vector2(
        (2 * e.offsetX) / host.clientWidth - 1,
        1 - (2 * e.offsetY) / host.clientHeight,
      ),
      cam,
    );
    const hit = ray
      .intersectObjects(lines.children)
      .find(
        (hit) =>
          !direct ||
          filter.value !== "rims" ||
          rimOf[hit.index / 2] !== undefined,
      );
    if (!hit) return;
    const i = batch ? hit.index / 2 : lines.children.indexOf(hit.object);
    toggle(direct && filter.value === "rims" ? rimOf[i] : i);
  };
  worker.onerror = () => fail("CAD engine unavailable.");
  worker.onmessage = ({ data }) => {
    clearTimeout(timeout);
    if (!dialog.open) return;
    if (data.error) return fail(data.error);
    setBusy(false);
    if (data.lines) {
      edgeCount = data.lines.length;
      inside = data.inside ?? [];
      const all = data.lines.map((line, id) => ({ line, id }));
      showEdges(all);
      if (direct) {
        const count = inside.filter(Boolean).length;
        filter.disabled = false;
        corners = data.corners ?? [];
        selectCorners.hidden = !corners.length;
        selectCorners.textContent = "Select corners (" + corners.length + ")";
        rims = data.rims ?? [];
        const loops = rims.map((rim, j) => {
          const id = edgeCount + j;
          for (const member of rim.members) rimOf[member] = id;
          return { id, line: [] };
        });
        filter.options[1].textContent = "Circular edges (" + rims.length + ")";
        filter.options[1].disabled = !rims.length;
        filter.options[2].textContent = "Inside (" + count + ") · add material";
        filter.options[3].textContent =
          "Outside (" + (edgeCount - count) + ") · remove material";
        filter.value = rims.length ? "rims" : "all";
        filter.onchange = () => {
          showEdges(
            filter.value === "rims"
              ? loops
              : filter.value === "all"
                ? all
                : all.filter(
                    ({ id }) => inside[id] === (filter.value === "inside"),
                  ),
          );
          if (!busy) paint(false);
        };
        if (rims.length) showEdges(loops);
      }
      if (direct) {
        const geo = new T.BufferGeometry();
        geo.setAttribute(
          "position",
          new T.Float32BufferAttribute(data.lines.flat(2), 3),
        );
        geo.setAttribute(
          "color",
          new T.BufferAttribute(new Float32Array(edgeCount * 6), 3),
        );
        batch = new T.LineSegments(
          geo,
          new T.LineBasicMaterial({ vertexColors: true }),
        );
        lines.add(batch);
      } else
        for (const line of data.lines)
          lines.add(
            new T.Line(
              new T.BufferGeometry().setFromPoints(
                line.map((p) => new T.Vector3(...p)),
              ),
              new T.LineBasicMaterial(),
            ),
          );
      const bounds = new T.Box3().setFromObject(lines);
      lines.position.copy(bounds.getCenter(new T.Vector3())).negate();
      cam.position
        .set(1, -1, 0.85)
        .normalize()
        .multiplyScalar(bounds.getSize(new T.Vector3()).length() * 1.58);
      orbit.update();
      $("filletViews").inert = false;
      paint();
      return;
    }
    try {
      if (project.parts[selected] !== source) throw Error("Selection changed.");
      const solid = fromTriangles(kernel, data.points);
      const { x, y, z, color, angle, roll, pitch } = source;
      Object.assign(solid, { x, y, z, color, angle, roll, pitch });
      if (previewing) {
        comparison.inspect(solid);
        apply.textContent = "Apply result";
        preview.disabled = true;
        msg.textContent =
          "Preview only · Compare Original and Result, or choose Edges to edit the selection.";
      } else commit(solid);
    } catch (e) {
      fail(e.message);
    }
  };
  function commit(solid) {
    if (project.parts[selected] !== source)
      return fail("Selection changed. Close and try again.");
    if (edit(() => replaceBody(selected, solid))) dialog.close();
    else fail("Could not replace this body. Check assembly constraints.");
  }
  function calculate(asPreview) {
    if (busy || !chosen.size) return;
    previewing = asPreview;
    run({
      chosen: [...chosen],
      transition: direct && transition.checked,
      radius: $("edgeRadius").valueAsNumber,
      radii: Object.fromEntries(
        [...chosen].map((i) => [
          i,
          [0, 1].map(
            (k) =>
              radii[i]?.[k] ??
              (i >= edgeCount ? radii[i]?.[0] : undefined) ??
              $("edgeRadius").valueAsNumber,
          ),
        ]),
      ),
    });
  }
  preview.onclick = () => calculate(true);
  apply.onclick = () =>
    comparison.solid ? commit(comparison.solid) : calculate(false);
  run(job);
}

const slaDialog = $("slaDialog");
const slaControls = [...slaDialog.querySelectorAll("input,select")];
const slaStatus = $("slaStatus");
const slaSave = $("slaSave");
let slaBusy = false;
slaDialog.oncancel = (e) => {
  if (slaBusy) e.preventDefault();
};
$("slaClose").onclick = () => slaDialog.close();
$("slaOpen").onclick = () => {
  const spec = slaMachines[project.bed];
  if (!spec) return;
  $("slaTitle").textContent = project.bed + " · Native resin";
  $("slaScreen").textContent =
    spec.pixels +
    " × 2560 px · ." +
    spec.model.toLowerCase() +
    " · PrusaSlicer";
  $("slaNormal").value = $("slaInitial").value = "";
  $("slaFade").value = "10";
  $("slaStep").value = "0.05";
  $("slaTrees").checked = false;
  $("slaDensity").value = "100";
  $("slaDensityLabel").hidden = true;
  showIslands();
  slaSave.disabled = true;
  $("slaRun").disabled = !bridge;
  slaStatus.textContent = bridge
    ? "Enter exposure times for this printer and resin."
    : "Native export requires the Windows desktop app.";
  slaDialog.showModal();
};
slaDialog.oninput = () => {
  $("slaDensityLabel").hidden = !$("slaTrees").checked;
  showIslands();
  slaSave.disabled = true;
  slaStatus.textContent = "Slice again to apply changes.";
};
$("slaRun").onclick = async () => {
  const settings = {
    step: +$("slaStep").value,
    normal: $("slaNormal").valueAsNumber,
    bottom: $("slaInitial").valueAsNumber,
    fade: $("slaFade").valueAsNumber,
    trees: $("slaTrees").checked,
    ...($("slaTrees").checked
      ? { supportDensity: $("slaDensity").valueAsNumber }
      : {}),
  };
  if (
    !slaControls.every(
      (el) => (el.id === "slaDensity" && !settings.trees) || el.checkValidity(),
    ) ||
    !Number.isFinite(settings.normal) ||
    !Number.isFinite(settings.bottom) ||
    settings.bottom < settings.normal ||
    !Number.isInteger(settings.fade)
  ) {
    slaStatus.textContent =
      "Enter valid exposures and a whole fade count. Initial exposure must be at least normal exposure.";
    return;
  }
  const controls = [...slaControls, $("slaClose"), $("slaRun")];
  showIslands();
  slaSave.disabled = true;
  slaBusy = true;
  controls.forEach((el) => (el.disabled = true));
  slaStatus.textContent = "Slicing and scanning layer masks for islands…";
  try {
    const { report, error } = await bridge.slice({
      format: "resin",
      project,
      settings,
    });
    if (error) throw Error(error);
    showIslands(report.islands, download);
    slaStatus.textContent =
      report.layers +
      " layers · " +
      report.ml.toFixed(2) +
      " ml · " +
      Math.ceil(report.seconds / 60) +
      " min estimated · Ready for review";
    slaSave.disabled = false;
  } catch (e) {
    slaStatus.textContent = e.message;
  } finally {
    slaBusy = false;
    controls.forEach((el) => (el.disabled = false));
  }
};
slaSave.onclick = async () => {
  try {
    if (await bridge.save())
      slaStatus.textContent = "Archive saved. Inspect before printing.";
  } catch (e) {
    slaStatus.textContent = e.message;
  }
};

const net = $("network");
const netUpload = $("netUpload"),
  netStatus = $("netStatus");
let checkedTarget: string | undefined,
  transferring = false;
function invalidateTarget() {
  checkedTarget = undefined;
  netUpload.disabled = true;
  netStatus.textContent = "";
  $("netWarning").hidden = !/^http:\/\//i.test($("netHost").value);
}
net.oninput = (e) => {
  if (e.target === $("netHost") || e.target === $("netService")) {
    $("netKey").value = "";
    $("netHttp").checked = false;
  }
  invalidateTarget();
};
net.oncancel = (e) => {
  if (transferring) e.preventDefault();
};
net.onclose = () => {
  $("netKey").value = "";
  $("netHttp").checked = false;
  invalidateTarget();
};
$("transfer").onclick = () => {
  if ($("saveJob").disabled) return;
  $("netJob").textContent = project.bed + " · Current native G-code";
  invalidateTarget();
  net.showModal();
};
$("netClose").onclick = () => net.close();
async function transfer(upload: boolean) {
  if (transferring || $("saveJob").disabled || (upload && !checkedTarget))
    return;
  const target = {
    host: $("netHost").value,
    service: $("netService").value,
    key: $("netKey").value,
    allowHttp: $("netHttp").checked,
  };
  const token = upload ? checkedTarget : undefined;
  invalidateTarget();
  const controls = net.querySelectorAll("input,select,button");
  transferring = true;
  controls.forEach((el) => (el.disabled = true));
  netStatus.textContent = upload
    ? "Waiting for transfer confirmation…"
    : "Checking server…";
  try {
    const result = await bridge.network({ target, token });
    if (result.error) throw Error(result.error);
    if (upload) {
      $("netKey").value = "";
      netStatus.textContent =
        "Uploaded " + result.file + " · Review on the server.";
    } else {
      checkedTarget = result.token;
      netStatus.textContent =
        target.service +
        " · " +
        result.state +
        (result.percent === null ? "" : " · " + result.percent + "%") +
        " · Checked for two minutes";
    }
  } catch (e) {
    netStatus.textContent = e.message;
  } finally {
    transferring = false;
    controls.forEach((el) => (el.disabled = false));
    netUpload.disabled = !checkedTarget;
  }
}
$("netCheck").onclick = () => transfer(false);
netUpload.onclick = () => transfer(true);
motionPanel(() => ({ project, index: selected, objects }), download);

materialPanel(() => ({ project, selected, objects }), edit, download);
inspectionPanel(() => project.parts[selected], download);

picturePanel(
  () => beds[project.bed],
  (body) => {
    if (!add(body)) return false;
    view(undefined, true);
    return true;
  },
);

scanPanel(
  () => beds[project.bed],
  (body) => {
    if (!add(body)) return false;
    view(undefined, true);
    return true;
  },
);
