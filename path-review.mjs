import { beds } from "./model.mjs";
import { machines } from "./driver.mjs";

// Replay the subset emitted by our native FFF slicer. This does not emulate
// firmware, levelling, offsets or tool-changing macros.
function replay(text, s, events) {
  for (const row of text.matchAll(/[^\n]*\n|[^\n]+$/g)) {
    s.line++;
    const raw = row[0].trim();
    if (raw === ";LAYER_CHANGE") {
      s.layer++;
      s.custom = false;
      events.layer(row.index, s);
      continue;
    }
    if (raw.startsWith(";TYPE:")) s.custom = raw === ";TYPE:Custom";
    const code = raw.split(";", 1)[0].trim().toUpperCase();
    if (!code) continue;
    const cmd = code.match(/^([GMT])0*(\d+)/);
    if (!cmd) {
      events.warn("Unmodelled macro or command");
      continue;
    }
    const op = cmd[1] + Number(cmd[2]);
    const fail = (message) => {
      throw Error("G-code line " + s.line + " · " + message);
    };
    if (op === "M112" || op === "M999")
      fail("Emergency stop or reset in print job.");
    if (op === "G20") fail("Inch coordinates are unsupported.");
    if (op === "G90" || op === "G91") {
      s.relative = op === "G91";
      continue;
    }
    if (op === "M82" || op === "M83") {
      s.relativeE = op === "M83";
      continue;
    }
    if (op === "G28") {
      s.X = s.Y = s.Z = null;
      continue;
    }
    if (cmd[1] === "T") {
      const t = Number(cmd[2]);
      if (t === 255 && s.tools > 1) {
        s.tool = -1;
        continue;
      }
      if (t >= s.tools) fail("Tool T" + t + " is unavailable.");
      s.tool = t;
      continue;
    }
    const heat = ["M104", "M109", "M140", "M190"].includes(op);
    const arc = op === "G2" || op === "G3";
    if (!heat && !arc && op !== "G0" && op !== "G1" && op !== "G92") {
      if (cmd[1] === "G" && op !== "G21" && op !== "G4")
        events.warn("Unmodelled " + op);
      continue;
    }
    const p = Object.create(null);
    let offset = cmd[0].length;
    const param = /\s*([A-Z])\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))/y;
    while (offset < code.length) {
      param.lastIndex = offset;
      const m = param.exec(code);
      if (!m || !Number.isFinite(+m[2]) || Object.hasOwn(p, m[1]))
        fail("Invalid or duplicate parameter in " + op + ".");
      p[m[1]] = +m[2];
      offset = param.lastIndex;
    }
    if (heat) {
      const bed = op === "M140" || op === "M190";
      const t = p.T ?? s.tool;
      if (!bed && (!Number.isInteger(t) || t < 0 || t >= s.tools))
        fail("Invalid heater tool.");
      for (const value of [p.S, p.R]) {
        if (value === undefined) continue;
        if (value < 0 || value > (bed ? 120 : 290))
          fail((bed ? "Bed" : "Nozzle") + " target outside review limits.");
        events.heat(bed, t, value);
      }
      continue;
    }
    if (op === "G92") {
      if (!Object.keys(p).length) fail("Unspecified coordinate reset.");
      if (["X", "Y", "Z"].some((axis) => axis in p))
        fail("XYZ coordinate resets cannot be verified.");
      if ("E" in p) s.E = p.E;
      continue;
    }
    if ("F" in p) {
      if (p.F <= 0) fail("Feed rate must be positive.");
      s.feed = p.F;
    }
    const x = s.X,
      y = s.Y,
      z = s.Z;
    const delta = "E" in p ? (s.relativeE ? p.E : p.E - s.E) : 0;
    s.E += delta;
    for (const axis of ["X", "Y", "Z"])
      if (axis in p) {
        if (!s.relative) s[axis] = p[axis];
        else if (s[axis] != null) s[axis] += p[axis];
      }
    if (arc) events.warn("Arc interiors omitted · endpoints checked");
    if (!s.layer || s.custom) continue;
    const deposit =
      delta > 0 &&
      (arc || (("X" in p || "Y" in p) && (x !== s.X || y !== s.Y)));
    const outside = (v, max) => v !== null && (v < -0.001 || v > max + 0.001);
    const [w, d, h] = s.bed;
    if (deposit) {
      if (s.tool < 0) fail("Extrusion without an active tool.");
      if ([x, y, s.X, s.Y, s.Z].includes(null))
        fail("Unknown position during extrusion.");
      if (
        outside(x, w) ||
        outside(y, d) ||
        outside(s.X, w) ||
        outside(s.Y, d) ||
        outside(z, h) ||
        outside(s.Z, h)
      )
        fail("Extrusion outside build volume.");
    } else if (outside(s.X, w) || outside(s.Y, d) || outside(s.Z, h))
      events.warn(
        "Travel outside nominal bed · inspect parking and purge moves",
      );
    if (
      x != null &&
      y != null &&
      s.X != null &&
      s.Y != null &&
      (x !== s.X || y !== s.Y || arc)
    )
      events.move(x, y, s.X, s.Y, deposit, arc, s);
  }
}

export function reviewPaths(text, printer) {
  const machine = machines[printer];
  if (!machine) throw Error("Unsupported FDM printer.");
  const state = {
    X: null,
    Y: null,
    Z: null,
    E: 0,
    relative: false,
    relativeE: false,
    layer: 0,
    line: 0,
    custom: false,
    tool: 0,
    tools: machine.tools,
    feed: 0,
    bed: beds[printer].slice(0, 3),
  };
  const warnings = new Set(),
    layers = [],
    heaters = new Map();
  const summary = {
    extrusions: 0,
    travel: 0,
    print: 0,
    nozzle: 0,
    bed: 0,
    maxFeed: 0,
    arcs: 0,
    layers: 0,
  };
  replay(text, state, {
    layer(index, s) {
      if (layers.length >= 20000) throw Error("Too many layers to review.");
      layers.push({
        index,
        state: { ...s, layer: s.layer - 1, line: s.line - 1 },
      });
    },
    heat(bed, t, target) {
      const key = bed ? "bed" : "nozzle";
      summary[key] = Math.max(summary[key], target);
      heaters.set(bed ? "Bed" : "T" + (machine.mmu ? 0 : t), target);
    },
    warn(m) {
      if (warnings.size < 10) warnings.add(m);
    },
    move(x, y, u, v, deposit, arc, s) {
      if (deposit) {
        summary.extrusions++;
        const heater = "T" + (machine.mmu ? 0 : s.tool);
        if (!heaters.get(heater))
          warnings.add(
            heater + " extrusion without a positive explicit heater target",
          );
      }
      if (arc) summary.arcs++;
      else summary[deposit ? "print" : "travel"] += Math.hypot(u - x, v - y);
      summary.maxFeed = Math.max(summary.maxFeed, s.feed);
    },
  });
  if (!summary.extrusions) throw Error("No annotated layer extrusion found.");
  summary.layers = layers.length;
  for (const [heater, t] of heaters)
    if (t > 0)
      warnings.add(
        heater + " last explicit target " + t + " °C · verify shutdown",
      );
  if (!summary.nozzle) warnings.add("No explicit nozzle heating detected");
  function layer(number) {
    if (!Number.isInteger(number) || number < 1 || number > layers.length)
      throw Error("Layer out of range.");
    const { index, state: s } = layers[number - 1];
    const segments = [];
    let z = null;
    replay(
      text.slice(index, layers[number]?.index ?? text.length),
      { ...s },
      {
        layer() {},
        warn() {},
        heat() {},
        move(x, y, u, v, deposit, arc, p) {
          if (deposit && z === null) z = p.Z;
          if (arc) return;
          if (segments.length >= 600000)
            throw Error("Layer exceeds 100,000 preview segments.");
          segments.push(x, y, u, v, deposit ? p.tool : -1, p.feed);
        },
      },
    );
    return { number, z, segments: new Float32Array(segments) };
  }
  return { layer, summary, warnings: [...warnings] };
}
