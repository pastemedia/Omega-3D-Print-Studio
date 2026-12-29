import { sketchSnapshot, editVertex } from "./sketch-edit.mjs";
import { sketchReview } from "./sketch-review.mjs";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { defaults, solve, startDirection, validateFeature } from "./design.mjs";
import { fromTriangles } from "./stl.mjs";
import { mesh } from "./model.mjs";
const $ = (id: string) => document.getElementById(id) as any;
const icons = {
  Sketch: "M4 5H17L20 16L10 20L4 14ZM2 3H6V7H2ZM15 3H19V7H15ZM8 18H12V22H8Z",
  Fillet: "M4 21V12Q4 4 12 4H21M9 21V13Q9 9 13 9H21M4 4H7M4 4V7",
  Loft: "M3 17Q12 13 21 17Q12 24 3 17ZM7 5Q12 1 17 5Q12 9 7 5ZM7 5L3 17M17 5L21 17",
  Sweep:
    "M3 19Q7 10 13 12T20 4M3 15Q6 6 12 8T16 3M3 15C0 16 2 21 4 19M16 3L20 4",
  assembly:
    "M2 8L8 5L14 8V15L8 18L2 15ZM2 8L8 11L14 8M8 11V18M11 5L16 2L22 5V13L17 16M16 9L22 5",
  edges:
    "M3 7L12 2L21 7V17L12 22L3 17ZM3 7L12 12L21 7M12 12V22M12 2V10M3 17L12 12L21 17",
  gridToggle: "M3 3H21V21H3ZM9 3V21M15 3V21M3 9H21M3 15H21",
};
for (const [key, d] of Object.entries(icons))
  $(key).insertAdjacentHTML(
    "afterbegin",
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>',
  );
const notes = {
  Sketch:
    "Blue points can move. Green points are constrained. Gold points are pinned. Click a letter to toggle its pin. A stays fixed. A length of 0 clears the length target.",
  Loft: "Three rounded sections. The middle section scales with Waist. Twist rotates the top about its centre. Ruled joins sections with straight segments.",
  Sweep:
    "Sweep a section along a cubic Bézier in the XZ plane. Reach controls the vertical tangents at both ends. Avoid tight bends.",
  Fillet:
    "Choose a box edge set. Vertical edges allow two radii along the edge direction. For the other sets use one constant radius.",
};
const names = {
  round: "Corner fillet R",
  height: "Height",
  width: "Width",
  depth: "Depth",
  topWidth: "Top width",
  topDepth: "Top depth",
  corner: "Corner R",
  shift: "X offset",
  waist: "Waist %",
  twist: "Twist °",
  ruled: "Ruled",
  section: "Section",
  diameter: "Section size",
  span: "X span",
  reach: "Reach",
  radius: "Radius",
  end: "End radius",
  group: "Edge set",
};
export function featureEditor(getKernel, save) {
  const dialog = $("designer"),
    params = $("params"),
    svg = $("drawing"),
    status = $("cadStatus"),
    stage = $("stage");
  let previousProfile,
    draft,
    worker,
    timer,
    preview,
    source,
    renderer,
    orbit,
    camera,
    scene,
    obj,
    coords,
    drag = -1;
  function message(text, bad = false) {
    status.textContent = text;
    status.style.color = bad ? "#ffaf88" : "#76e6c7";
  }
  function stop() {
    $("building").hidden = true;
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
  }
  function invalidate() {
    stop();
    preview = null;
    $("commitFeature").disabled = true;
    $("stepOut").disabled = true;
    $("building").hidden = true;
    if (renderer) renderer.domElement.hidden = true;
    svg.style.display = draft.type === "Sketch" ? "block" : "none";
    if (draft.type === "Sketch") draw();
    else message("Parameters changed. Preview the solid to check the result.");
  }
  function draw() {
    let points = draft.points,
      review;
    try {
      points = solve(draft);
      review = sketchReview(draft, points);
      const { freedom, axes, dependent } = review;
      const moves = axes.flatMap((axis, i) =>
        axis ? [String.fromCharCode(65 + i) + " " + axis] : [],
      );
      message(
        (freedom
          ? freedom +
            " local degree" +
            (freedom === 1 ? "" : "s") +
            " of freedom · Movable in blue · " +
            moves.join(", ")
          : "Fully constrained locally · 0 degrees of freedom") +
          (dependent.length
            ? " · Dependent at this position · " +
              dependent.slice(0, 3).join(", ") +
              (dependent.length > 3 ? " +" + (dependent.length - 3) : "")
            : ""),
      );
    } catch (e) {
      message(e.message, true);
    }
    if (drag < 0) {
      const x = points.map((p) => p[0]),
        y = points.map((p) => p[1]);
      const scale = Math.min(
        394 / Math.max(1, Math.max(...x) - Math.min(...x)),
        300 / Math.max(1, Math.max(...y) - Math.min(...y)),
      );
      coords = {
        scale,
        x: 250 - (scale * (Math.max(...x) + Math.min(...x))) / 2,
        y: 200 + (scale * (Math.max(...y) + Math.min(...y))) / 2,
      };
    }
    const xy = points.map(([x, y]) => [
      coords.x + x * coords.scale,
      coords.y - y * coords.scale,
    ]);
    svg.innerHTML =
      '<polygon points="' +
      xy.join(" ") +
      '" stroke="#68e5c7" stroke-width="2" fill="#43cbb22b"/>';
    xy.forEach(([x, y], i) => {
      const [u, v] = xy[(i + 1) % xy.length];
      const length = Math.hypot(u - x, v - y) / coords.scale;
      svg.insertAdjacentHTML(
        "beforeend",
        '<g fill="#cde3f0" stroke="none" font-size="13"><text x="' +
          (x + 10) +
          '" y="' +
          (y - 10) +
          '">' +
          String.fromCharCode(65 + i) +
          '</text><text text-anchor="middle" x="' +
          (x + u) / 2 +
          '" y="' +
          ((y + v) / 2 - 8) +
          '">' +
          length.toFixed(2) +
          '</text></g><circle data-id="' +
          i +
          '" cx="' +
          x +
          '" cy="' +
          y +
          '" r="6" stroke="#13212e" fill="' +
          (!review
            ? "#ff9378"
            : !i || draft.locks[i]
              ? "#ffbc65"
              : review.axes[i]
                ? "#58baff"
                : "#69f0d0") +
          '" style="cursor:grab"/>',
      );
    });
  }
  svg.onpointerdown = (e) => {
    if (!e.target.hasAttribute("data-id")) return;
    if (draft.locks[+e.target.dataset.id]) return;
    drag = +e.target.dataset.id;
    svg.setPointerCapture(e.pointerId);
  };
  svg.onpointermove = (e) => {
    if (drag < 0) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      svg.getScreenCTM().inverse(),
    );
    const round = (x) => Math.round(x * 10) / 10;
    draft.points[drag] = [
      round((p.x - coords.x) / coords.scale),
      round((coords.y - p.y) / coords.scale),
    ];
    invalidate();
  };
  svg.onlostpointercapture = () => {
    drag = -1;
    try {
      draft.points = solve(draft).map((p) => p.map((v) => +v.toFixed(5)));
    } catch {}
    renderFields();
    draw();
  };
  function field(parent, key, values = null) {
    const label = document.createElement("label");
    label.textContent = names[key];
    const input = document.createElement(values ? "select" : "input") as any;
    if (values) for (const v of values) input.add(new Option(v, v));
    else if (typeof draft[key] === "boolean") {
      input.type = "checkbox";
      input.checked = draft[key];
    } else {
      input.type = "number";
      input.step = "any";
    }
    input.value = draft[key];
    input.oninput = () => {
      draft[key] = values
        ? input.value
        : input.type === "checkbox"
          ? input.checked
          : input.valueAsNumber;
      if (key === "group" || (key === "radius" && draft.group !== "Vertical"))
        draft.end = draft.radius;
      if (key === "group") renderFields();
      invalidate();
    };
    label.append(input);
    parent.append(label);
  }
  function historyPanel() {
    const panel = document.createElement("details");
    panel.className = "operations";
    const ops = draft.operations ?? [];
    panel.open = ops.length > 0;
    panel.innerHTML =
      "<summary>Feature history · " +
      ops.length +
      "</summary><p>1 · Base " +
      draft.type +
      "<br>Local millimetres. Top follows body height. On an oriented plane, set the XYZ origin, tilt from +Z and azimuth from +X. Bosses grow outward, pockets cut inward. Holes pass through.</p>";
    params.append(panel);
    function button(parent, label, title, action, disabled = false) {
      const b = document.createElement("button");
      b.textContent = label;
      b.title = title;
      b.setAttribute("aria-label", title);
      b.disabled = disabled;
      b.onclick = () => {
        const y = params.scrollTop;
        action();
        renderFields();
        invalidate();
        params.scrollTop = y;
      };
      parent.append(b);
    }
    ops.forEach((op, i) => {
      const card = document.createElement("div");
      card.className = "operation";
      const title = "Operation " + (i + 1);
      const bar = document.createElement("section");
      const enabled = document.createElement("input");
      enabled.type = "checkbox";
      enabled.checked = op.enabled;
      enabled.setAttribute("aria-label", title + " enabled");
      enabled.onchange = () => {
        op.enabled = enabled.checked;
        invalidate();
      };
      bar.append(enabled, i + 2 + " · " + op.kind);
      const move = (d) => {
        [ops[i], ops[i + d]] = [ops[i + d], ops[i]];
      };
      button(bar, "↑", title + " earlier", () => move(-1), i === 0);
      button(bar, "↓", title + " later", () => move(1), i === ops.length - 1);
      button(bar, "×", title + " remove", () => ops.splice(i, 1));
      card.append(bar);
      const grid = document.createElement("div");
      function choose(labelText, choices, current, change) {
        const label = document.createElement("label");
        label.textContent = labelText;
        const field = document.createElement("select");
        field.setAttribute("aria-label", title + " " + labelText);
        for (const value of choices) field.add(new Option(value, value));
        field.value = current;
        field.onchange = () => {
          const scroll = params.scrollTop;
          change(field.value);
          renderFields();
          invalidate();
          params.scrollTop = scroll;
        };
        label.append(field);
        grid.append(label);
      }
      choose(
        "Section",
        ["Circle", "Rectangle", "Slot"],
        op.section ?? "Circle",
        (value) => {
          op.section = value;
          if (value === "Circle") {
            delete op.span;
            delete op.spin;
          } else {
            op.span ??= op.diameter * 2;
            op.spin ??= 0;
          }
        },
      );
      choose(
        "Plane",
        ["Top", "Oriented"],
        op.z === undefined ? "Top" : "Oriented",
        (value) => {
          if (value === "Oriented")
            Object.assign(op, { z: draft.height ?? 0, tilt: 0, azimuth: 0 });
          else {
            delete op.z;
            delete op.tilt;
            delete op.azimuth;
          }
        },
      );
      function number(key, labelText) {
        const label = document.createElement("label");
        const input = document.createElement("input");
        label.textContent = labelText;
        input.type = "number";
        input.step = key === "count" ? "1" : "any";
        input.value = op[key];
        input.setAttribute("aria-label", title + " " + key);
        input.oninput = () => {
          op[key] = input.valueAsNumber;
          invalidate();
        };
        label.append(input);
        grid.append(label);
      }
      number("x", "X");
      number("y", "Y");
      if (op.z !== undefined) {
        number("z", "Z");
        number("tilt", "Tilt · °");
        number("azimuth", "Azimuth · °");
      }
      number("diameter", op.span === undefined ? "Diameter" : "Width");
      if (op.span !== undefined) {
        number("span", "Length");
        number("spin", "Rotation · °");
      }
      if (op.kind !== "Hole")
        number("depth", op.kind === "Boss" ? "Height" : "Depth");
      choose(
        "Pattern",
        ["Single", "Linear", "Polar"],
        op.pattern ?? "Single",
        (value) => {
          for (const key of ["pattern", "count", "du", "dv", "radius", "sweep"])
            delete op[key];
          if (value === "Linear")
            Object.assign(op, { pattern: value, count: 2, du: 12, dv: 0 });
          if (value === "Polar")
            Object.assign(op, {
              pattern: value,
              count: 4,
              radius: 10,
              sweep: 360,
            });
        },
      );
      if (op.pattern) {
        number("count", "Count");
        if (op.pattern === "Linear") {
          number("du", "Step U");
          number("dv", "Step V");
        } else {
          number("radius", "Pitch radius");
          number("sweep", "Sweep · °");
        }
      }
      card.append(grid);
      panel.append(card);
    });
    for (const kind of ["Hole", "Pocket", "Boss"]) {
      button(
        panel,
        "+ " + kind,
        "Add " + kind,
        () => {
          const centered = ["Loft", "Sweep"].includes(draft.type);
          draft.operations = ops;
          ops.push({
            kind,
            enabled: true,
            x: centered ? 0 : 15,
            y: centered ? 0 : 15,
            diameter: 8,
            depth: 4,
          });
          requestAnimationFrame(() =>
            params
              .querySelector(".operation:last-of-type")
              ?.scrollIntoView({ block: "nearest" }),
          );
        },
        ops.length >= 24,
      );
    }
  }
  function renderFields() {
    params.replaceChildren();
    const note = document.createElement("p");
    note.textContent = notes[draft.type];
    params.append(note);
    historyPanel();
    const keys = Object.keys(defaults(draft.type)).filter(
      (k) =>
        !["type", "points", "rules", "lengths", "locks", "dimensions"].includes(
          k,
        ) && !(k === "end" && draft.group !== "Vertical"),
    );
    let row;
    keys.forEach((k, i) => {
      if (i % 2 === 0) {
        row = document.createElement("section");
        params.append(row);
      }
      field(
        row,
        k,
        k === "group"
          ? ["Vertical", "Top", "Bottom", "All"]
          : k === "section"
            ? ["Circle", "Square"]
            : null,
      );
    });
    if (draft.type !== "Sketch") return;
    params.insertAdjacentHTML(
      "beforeend",
      '<div class="edge"><div></div><div>X</div><div>Y</div><div>Edge</div><div>Length</div></div>',
    );
    draft.points.forEach((p, i) => {
      const row = document.createElement("div");
      row.className = "edge";
      const name = String.fromCharCode(65 + i);
      row.innerHTML =
        "<div>" +
        name +
        '</div><input type="number" step="any"><input type="number" step="any"><select><option value="">Free</option><option>H</option><option>V</option><option>Angle</option>' +
        "<option>Equal</option><option value='EqualParallel'>Equal + parallel</option><option value='EqualPerpendicular'>Equal + perpendicular</option><option>Parallel</option><option>Perpendicular</option><option>Turn</option>" +
        '</select><input type="number" min="0" step="any"><button title="Remove vertex">−</button>';
      const items = row.querySelectorAll("input");
      items.forEach((input, k) => {
        input.setAttribute("aria-label", name + " " + ["X", "Y", "length"][k]);
        input.value = k === 2 ? draft.lengths[i] : p[k];
        input.disabled = k === 2 && draft.rules[i].startsWith("Equal");
        input.oninput = () => {
          if (k === 2) draft.lengths[i] = input.valueAsNumber;
          else p[k] = input.valueAsNumber;
          invalidate();
        };
      });
      const select = row.querySelector("select");
      select.value = draft.rules[i].split(":")[0];
      if (
        [
          "Equal",
          "EqualParallel",
          "EqualPerpendicular",
          "Parallel",
          "Perpendicular",
          "Turn",
        ].includes(select.value)
      ) {
        const ref = document.createElement("select");
        ref.setAttribute("aria-label", name + " reference edge");
        ref.style.gridColumn = "2 / span 2";
        draft.points.forEach((_, j) => {
          if (j !== i)
            ref.add(
              new Option(
                String.fromCharCode(65 + j) +
                  " → " +
                  String.fromCharCode(65 + ((j + 1) % draft.points.length)),
                String(j),
              ),
            );
        });
        ref.value = draft.rules[i].split(":")[1] || "0";
        ref.onchange = () => {
          const fields = draft.rules[i].split(":");
          fields[1] = ref.value;
          draft.rules[i] = fields.join(":");
          invalidate();
        };
        row.append(ref);
      }
      if (["Angle", "Turn"].includes(select.value)) {
        const degrees = document.createElement("input");
        degrees.type = "number";
        degrees.step = "any";
        degrees.value = draft.rules[i].split(":").at(-1);
        degrees.setAttribute("aria-label", name + " angle in degrees");
        degrees.title =
          select.value === "Angle"
            ? "Direction from +X in degrees"
            : "Degrees from reference edge";
        degrees.style.gridColumn =
          select.value === "Angle" ? "2 / span 2" : "4 / span 2";
        degrees.oninput = () => {
          draft.rules[i] = draft.rules[i]
            .split(":")
            .slice(0, -1)
            .concat(degrees.value)
            .join(":");
          invalidate();
        };
        row.append(degrees, "°");
      }
      select.onchange = () => {
        const kind = select.value;
        draft.rules[i] =
          kind === "Angle"
            ? "Angle:0"
            : [
                  "Equal",
                  "EqualParallel",
                  "EqualPerpendicular",
                  "Parallel",
                  "Perpendicular",
                  "Turn",
                ].includes(kind)
              ? kind + ":" + (i ? 0 : 1) + (kind === "Turn" ? ":90" : "")
              : kind;
        renderFields();
        invalidate();
      };
      const del = row.querySelector("button");
      del.disabled = draft.points.length === 3;
      del.onclick = () => changeVertex("remove", i);
      const pin = document.createElement("button");
      pin.textContent = name;
      pin.title = "Fix " + name + " at entered coordinates";
      pin.setAttribute("aria-pressed", String(draft.locks[i]));
      pin.disabled = !i;
      pin.onclick = () => {
        draft.locks[i] = !draft.locks[i];
        renderFields();
        invalidate();
      };
      row.firstElementChild.replaceWith(pin);
      params.append(row);
    });
    const add = document.createElement("button");
    add.textContent = "+ Vertex";
    add.disabled = draft.points.length >= 20;
    const choose = document.createElement("select");
    choose.setAttribute("aria-label", "Insert vertex on edge");
    draft.points.forEach((_, i) =>
      choose.add(
        new Option(
          String.fromCharCode(65 + i) +
            " → " +
            String.fromCharCode(65 + ((i + 1) % draft.points.length)),
          String(i),
        ),
      ),
    );
    choose.selectedIndex = draft.points.length - 1;
    choose.disabled = add.disabled;
    add.onclick = () => changeVertex("insert", +choose.value);
    function changeVertex(action, i) {
      try {
        const { cleared, profile } = editVertex(draft, action, i);
        previousProfile = { snapshot: sketchSnapshot(draft), cleared };
        Object.assign(draft, profile);
        renderFields();
        invalidate();
      } catch (e) {
        message(e.message, true);
      }
    }
    const solveBtn = document.createElement("button");
    solveBtn.textContent = "Apply constraints";
    solveBtn.onclick = () => {
      try {
        draft.points = solve(draft).map((p) => p.map((v) => +v.toFixed(5)));
        renderFields();
        invalidate();
      } catch (e) {
        message(e.message, true);
      }
    };
    const tools = document.createElement("section");
    tools.append(choose, add, solveBtn);
    choose.style.width = "auto";
    const header = params.querySelector(".edge");
    header.before(tools);
    if (previousProfile) {
      const info = document.createElement("p");
      info.setAttribute("role", "status");
      const removed = previousProfile.cleared;
      info.textContent =
        (removed.length
          ? "Cleared from previous profile · " + removed.join(", ")
          : "All previous constraints retained") +
        ". Restoring also reverts later profile edits.";
      const restore = document.createElement("button");
      restore.textContent = "Restore previous profile";
      restore.onclick = () => {
        Object.assign(draft, previousProfile.snapshot);
        previousProfile = null;
        renderFields();
        invalidate();
      };
      header.before(info, restore);
    }
    const addDim = document.createElement("button");
    addDim.textContent = "+ Point dimension";
    addDim.disabled = draft.dimensions.length >= 40;
    addDim.onclick = () => {
      const [x, y] = draft.points[0],
        [u, v] = draft.points[2];
      draft.dimensions.push({
        kind: "Distance",
        a: 0,
        b: 2,
        value: Math.hypot(u - x, v - y),
      });
      renderFields();
      invalidate();
    };
    params.append(addDim);
    draft.dimensions.forEach((dim, j) => {
      const row = document.createElement("section");
      for (const key of ["a", "b", "kind"]) {
        const input = document.createElement("select");
        input.setAttribute("aria-label", "Dimension " + (j + 1) + " " + key);
        if (key === "kind")
          for (const kind of ["Distance", "ΔX", "ΔY"])
            input.add(new Option(kind, kind));
        else
          draft.points.forEach((_, i) =>
            input.add(new Option(String.fromCharCode(65 + i), String(i))),
          );
        input.value = String(dim[key]);
        input.onchange = () => {
          dim[key] = key === "kind" ? input.value : +input.value;
          setup.hidden = dim.kind !== "Distance";
          angle.value = "";
          invalidate();
        };
        row.append(input);
      }
      const value = document.createElement("input");
      value.type = "number";
      value.step = "any";
      value.value = dim.value;
      value.setAttribute("aria-label", "Dimension " + (j + 1) + " mm");
      value.oninput = () => {
        dim.value = value.valueAsNumber;
        invalidate();
      };
      const remove = document.createElement("button");
      remove.textContent = "−";
      remove.title = "Remove dimension";
      remove.onclick = () => {
        draft.dimensions.splice(j, 1);
        renderFields();
        invalidate();
      };
      row.append(value, remove);
      const setup = document.createElement("div");
      setup.className = "startDirection";
      setup.hidden = dim.kind !== "Distance";
      const angle = document.createElement("input");
      angle.type = "number";
      angle.step = "any";
      angle.placeholder = "Degrees";
      angle.setAttribute("aria-label", "Start angle " + (j + 1));
      const seed = document.createElement("button");
      seed.textContent = "Set start angle";
      seed.onclick = () => {
        try {
          draft.points = startDirection(draft, j, angle.valueAsNumber);
          renderFields();
          invalidate();
        } catch (e) {
          message(e.message, true);
        }
      };
      setup.append(angle, seed);
      const note = document.createElement("small");
      note.textContent = "From +X toward +Y. Sets the starting positions only.";
      setup.append(note);
      params.append(row, setup);
    });
  }
  function display() {
    if (!renderer) {
      renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setSize(900, 720, false);
      stage.append(renderer.domElement);
      camera = new T.PerspectiveCamera(36, 1.25, 0.01, 10000);
      camera.up.set(0, 0, 1);
      scene = new T.Scene();
      const light = new T.DirectionalLight(0xfff6dd, 2.6);
      light.position.set(3, -4, 6);
      const rim = new T.DirectionalLight(0xc5e6ff, 2);
      rim.position.set(-3, 3, 2);
      scene.add(light, rim, new T.HemisphereLight(0xffffff, 0x9ab7db, 1.4));
      orbit = new OrbitControls(camera, renderer.domElement);
      orbit.addEventListener("change", () => renderer.render(scene, camera));
    }
    if (obj) {
      scene.remove(obj);
      obj.geometry.dispose();
      obj.material.dispose();
    }
    obj = mesh(preview);
    scene.add(obj);
    obj.position.z = 0;
    renderer.domElement.hidden = false;
    svg.style.display = "none";
    camera.position
      .set(0.9, -1.4, 0.85)
      .normalize()
      .multiplyScalar(Math.hypot(preview.w, preview.d, preview.h) * 1.95);
    orbit.target.set(0, 0, 0);
    orbit.update();
    renderer.render(scene, camera);
  }
  function build() {
    try {
      invalidate();
      validateFeature(draft);
      if (draft.type === "Sketch") {
        draft.points = solve(draft);
        renderFields();
      }
      message("Building solid with Open Cascade…");
      $("building").hidden = false;
      worker = new Worker("cad-engine.js", { type: "module" });
      timer = setTimeout(() => {
        stop();
        message("Build timed out. Simplify the profile.", true);
      }, 30000);
      worker.onerror = () => {
        stop();
        message("CAD engine could not load.", true);
      };
      worker.onmessage = ({ data }) => {
        stop();
        try {
          if (data.error) throw Error(data.error);
          preview = fromTriangles(getKernel(), data.points);
          preview.feature = structuredClone(draft);
          if (source)
            Object.assign(preview, {
              color: source.color,
              x: source.x,
              y: source.y,
              z: source.z,
              angle: source.angle,
              roll: source.roll,
              pitch: source.pitch,
              ...(source.group ? { group: source.group } : {}),
            });
          display();
          $("commitFeature").disabled = false;
          $("stepOut").disabled = false;
          message(
            [preview.w, preview.d, preview.h]
              .map((n) => n.toFixed(2))
              .join(" × ") + " mm · Drag to orbit",
          );
        } catch (e) {
          message(e.message, true);
        }
      };
    } catch (e) {
      message(e.message, true);
      return;
    }
    worker.postMessage(draft);
  }
  $("stepOut").onclick = () => {
    if (!preview) return;
    stop();
    $("stepOut").disabled = true;
    message("Writing CAD feature in local coordinates…");
    worker = new Worker("cad-engine.js", { type: "module" });
    function finish(msg, failed = false) {
      stop();
      $("stepOut").disabled = false;
      message(msg, failed);
    }
    timer = setTimeout(() => finish("Export timed out.", true), 30000);
    worker.onerror = () => finish("Cannot load STEP exporter.", true);
    worker.onmessage = ({ data }) => {
      if (!data.step) return finish(data.error || "Export failed.", true);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(data.step);
      link.download = draft.type + ".step";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      finish("STEP prepared in local feature coordinates.");
    };
    worker.postMessage({ step: true, feature: draft });
  };
  $("cancelFeature").onclick = () => dialog.close();
  dialog.onclose = stop;
  $("rebuild").onclick = build;
  $("profile").onclick = invalidate;
  $("commitFeature").onclick = () => {
    if (preview && save(preview, source)) dialog.close();
  };
  return function open(type, original = null) {
    previousProfile = null;
    source = original;
    draft = structuredClone(original?.feature || defaults(type));
    if (draft.type === "Sketch") draft.dimensions ??= [];
    if (draft.type === "Sketch") draft.locks ??= draft.points.map((_, i) => !i);
    if (original?.kind === "Box") {
      draft.width = original.w;
      draft.depth = original.d;
      draft.height = original.h;
    }
    $("featureTitle").textContent =
      type +
      "  /  " +
      {
        Sketch: "Constrained extrusion",
        Fillet: "Edge treatment",
        Sweep: "Bézier rail",
        Loft: "Three sections",
      }[type];
    $("commitFeature").textContent = source ? "Update solid" : "Create solid";
    $("profile").hidden = type !== "Sketch";
    renderFields();
    dialog.showModal();
    invalidate();
    if (type !== "Sketch") build();
  };
}
