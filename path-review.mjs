import { minimumPrintTarget } from "./temperature.mjs";
import { nozzleReview } from "./nozzle-review.mjs";
import { xyArc } from "./arc.mjs";
import { beds } from "./model.mjs";
import { machines } from "./driver.mjs";

// Replay the subset emitted by our native FFF slicer. This does not emulate
// firmware, levelling, offsets or tool-changing macros.
const modal = new Set([
  "G17",
  "G18",
  "G19",
  "G21",
  "G28",
  "G90",
  "G91",
  "G90.1",
  "G91.1",
  "M82",
  "M83",
  "M200",
  "M220",
  "M221",
]);
const modelFeatures = new Set([
  "Perimeter",
  "External perimeter",
  "Overhang perimeter",
  "Internal infill",
  "Solid infill",
  "Top solid infill",
  "Bridge infill",
  "Gap fill",
  "Ironing",
]);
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
    if (raw.startsWith(";WIDTH:")) {
      const width = Number(raw.slice(7));
      s.beadWidth = width > 0 && width <= 20 ? width : 0;
    }
    if (raw.startsWith(";TYPE:")) {
      s.model = modelFeatures.has(raw.slice(6).trim());
      s.custom = raw === ";TYPE:Custom";
      s.wipe = raw === ";TYPE:Wipe tower";
    }
    const code = raw.split(";", 1)[0].trim().toUpperCase();
    if (!code) continue;
    const cmd = code.match(/^([GMT])0*(\d+(?:\.\d+)?)/);
    if (/^N\s*\d/.test(code))
      throw Error(
        "G-code line " + s.line + " · Numbered commands cannot be verified.",
      );
    if (!cmd) {
      if (/^SET_HEATER_TEMPERATURE(?:\s|$)/.test(code))
        events.unverifiedHeat?.("SET_HEATER_TEMPERATURE", s.line);
      events.warn("Unmodelled macro or command");
      continue;
    }
    const op = cmd[1] + Number(cmd[2]);
    events.trace?.command?.(code, s);
    const fail = (message) => {
      throw Error("G-code line " + s.line + " · " + message);
    };
    if (
      cmd[1] === "G" &&
      !Number.isInteger(+cmd[2]) &&
      op !== "G90.1" &&
      op !== "G91.1"
    )
      fail("Unsupported fractional G command.");
    if (op === "M112" || op === "M999")
      fail("Emergency stop or reset in print job.");
    if (
      (modal.has(op) || cmd[1] === "T") &&
      /[GM]\s*\d/.test(code.slice(cmd[0].length))
    )
      fail("Unexpected second command in " + op + ".");
    if (op === "G20") fail("Inch coordinates are unsupported.");
    if (["G17", "G18", "G19"].includes(op)) {
      s.plane = op;
      continue;
    }
    if (op === "G90.1" || op === "G91.1") {
      s.absoluteCentre = op === "G90.1";
      continue;
    }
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
      if (!Number.isInteger(t) || t >= s.tools)
        fail("Tool T" + t + " is unavailable.");
      s.tool = t;
      continue;
    }
    if (["M200", "M220", "M221"].includes(op)) {
      if (op === "M200") s.flowModeUnknown = true;
      else if (!/^M22[01]\s+S100(?:\.0+)?$/.test(code))
        events.warn(
          "Firmware speed or flow overrides excluded from flow estimate",
        );
      continue;
    }
    // These can set chamber, standby or tool temperatures outside our model.
    if (
      op === "M141" ||
      op === "M191" ||
      op === "M568" ||
      (op === "G10" && /[RS]/.test(code.slice(cmd[0].length)))
    )
      events.unverifiedHeat?.(op, s.line);
    const heat = ["M104", "M109", "M140", "M190"].includes(op);
    const arc = op === "G2" || op === "G3";
    if (
      op !== "M302" &&
      !heat &&
      !arc &&
      op !== "G0" &&
      op !== "G1" &&
      op !== "G92"
    ) {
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
      if (!m || !Number.isFinite(+m[2]) || Object.hasOwn(p, m[1])) {
        const reason = !m
          ? "Malformed parameter"
          : !Number.isFinite(+m[2])
            ? "Non-finite " + m[1]
            : "Duplicate " + m[1];
        const at = offset + code.slice(offset).match(/^\s*/)[0].length;
        // Report only a bounded command fragment, never comments or the whole job.
        const excerpt = code
          .slice(Math.max(0, at - 36), at + 44)
          .replace(
            /[^A-Z0-9+ .-]/g,
            (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
          );
        fail(reason + " in " + op + " at column " + (at + 1) + " · " + excerpt);
      }
      if (m[1] === "G" || m[1] === "M")
        fail(
          "Unexpected second command " +
            m[1] +
            m[2].slice(0, 16) +
            " in " +
            op +
            ".",
        );
      p[m[1]] = +m[2];
      offset = param.lastIndex;
    }
    if (op === "M302") {
      if (
        Object.keys(p).some((k) => k !== "S" && k !== "P") ||
        (p.P !== undefined && p.P !== 0) ||
        (p.S !== undefined && p.S < minimumPrintTarget)
      )
        events.unverifiedHeat?.(op, s.line);
      continue;
    }
    if (heat) {
      const bed = op === "M140" || op === "M190";
      // Preset selectors such as I can override an apparent S0 shutdown.
      if (
        Object.keys(p).some((k) => k !== "S" && k !== "R" && (bed || k !== "T"))
      )
        events.unverifiedHeat?.(op, s.line);
      const t = p.T ?? s.tool;
      if (!bed && (!Number.isInteger(t) || t < 0 || t >= s.tools))
        fail("Invalid heater tool.");
      for (const value of [p.S, p.R]) {
        if (value === undefined) continue;
        if (value < 0 || value > (bed ? 120 : 290))
          fail((bed ? "Bed" : "Nozzle") + " target outside review limits.");
      }
      if (p.S !== undefined && p.R !== undefined)
        fail("Conflicting S and R heater targets.");
      if (p.R !== undefined && (op === "M104" || op === "M140"))
        fail("Unsupported R heater target.");
      const value = p.S ?? p.R;
      if (value !== undefined) {
        events.heat(bed, t, value, s.line, op, s.layer);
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
    events.trace?.move?.(delta, s);
    for (const axis of ["X", "Y", "Z"])
      if (axis in p) {
        if (!s.relative) s[axis] = p[axis];
        else if (s[axis] != null) s[axis] += p[axis];
      }

    if (!s.layer || s.custom) continue;
    let curve = null;
    if (arc) {
      if (s.plane !== "G17") fail("Only XY arcs can be reviewed.");
      try {
        curve = xyArc(x, y, s.X, s.Y, p, op === "G2", s.absoluteCentre);
      } catch (e) {
        fail(e.message);
      }
    }
    const deposit =
      delta > 0 &&
      (arc || (("X" in p || "Y" in p) && (x !== s.X || y !== s.Y)));
    const outside = (v, max) => v !== null && (v < -0.001 || v > max + 0.001);
    const [w, d, h] = s.bed;
    const bounds = curve ?? {
      minX: Math.min(x, s.X),
      minY: Math.min(y, s.Y),
      maxX: Math.max(x, s.X),
      maxY: Math.max(y, s.Y),
    };
    const beyond =
      bounds.minX < -0.001 ||
      bounds.minY < -0.001 ||
      bounds.maxX > w + 0.001 ||
      bounds.maxY > d + 0.001;
    if (deposit) {
      if (s.wipe && s.tower) {
        const t = s.tower;
        if (
          bounds.minX < t.x - 8 ||
          bounds.maxX > t.x + t.width + 8 ||
          bounds.minY < t.y - 8 ||
          bounds.maxY > t.y + 78
        )
          fail("Tower extrusion outside reserved space.");
        s.towerSeen = true;
      }
      if (s.tool < 0) fail("Extrusion without an active tool.");
      if ([x, y, s.X, s.Y, s.Z].includes(null))
        fail("Unknown position during extrusion.");
      if (
        beyond ||
        outside(x, w) ||
        outside(y, d) ||
        outside(s.X, w) ||
        outside(s.Y, d) ||
        outside(z, h) ||
        outside(s.Z, h)
      )
        fail("Extrusion outside build volume.");
    } else if (beyond || outside(s.X, w) || outside(s.Y, d) || outside(s.Z, h))
      events.warn(
        "Travel outside nominal bed · inspect parking and purge moves",
      );
    if (x != null && y != null && x === s.X && y === s.Y && !arc && s.Z !== z)
      events.vertical?.(x, y, x, y, false, null, s, null, z);
    if (
      x != null &&
      y != null &&
      s.X != null &&
      s.Y != null &&
      (x !== s.X || y !== s.Y || arc)
    ) {
      const distance = curve ? curve.length : Math.hypot(s.X - x, s.Y - y);
      const length = Math.hypot(distance, s.Z - z);
      // Nominal extrusion demand along this move, before acceleration or
      // firmware compensation. Compute once per command, not per arc chord.
      const factor = s.flowFactors[s.tool];
      const rate =
        deposit && factor > 0 && !s.flowModeUnknown && z !== null && s.feed > 0
          ? (delta * factor * s.feed) / (60 * length)
          : null;
      events.move(
        x,
        y,
        s.X,
        s.Y,
        deposit,
        curve,
        s,
        Number.isFinite(rate) ? rate : null,
        z,
      );
    }
  }
}

// PrusaSlicer writes the effective settings as comments, including inherited
// defaults absent from a partial INI. Never guess a missing filament diameter.
function flowSettings(text, profile, tools) {
  const values = { ...profile };
  for (const [, key, value] of text.matchAll(
    /^; (filament_diameter|filament_max_volumetric_speed|max_volumetric_speed|use_volumetric_e) = ([^\r\n]*)/gm,
  ))
    values[key] = value.trim();
  const number = (key, i) => {
    const list = String(values[key] ?? "").split(",");
    const n = Number(list.length === 1 ? list[0] : list[i]);
    return n > 0 && Number.isFinite(n) ? n : 0;
  };
  return Array.from({ length: tools }, (_, tool) => {
    const diameter = number("filament_diameter", tool);
    const caps = [
      number("filament_max_volumetric_speed", tool),
      number("max_volumetric_speed", 0),
    ].filter(Boolean);
    const factor =
      String(values.use_volumetric_e) === "1"
        ? 1
        : (Math.PI * diameter ** 2) / 4;
    return {
      tool,
      factor,
      limit: caps.length ? Math.min(...caps) : null,
      peak: 0,
      over: 0,
      unknown: 0,
      moves: 0,
    };
  });
}
export function reviewPaths(
  text,
  printer,
  tower = null,
  profile = {},
  trace,
  head,
) {
  // A bare carriage return can hide a command inside the previous comment.
  if (/\r(?!\n)/.test(text)) text = text.replace(/\r(?!\n)/g, "\n");
  const machine = machines[printer];
  if (!machine) throw Error("Unsupported FDM printer.");
  const flow = flowSettings(text, profile, machine.tools);
  const state = {
    flowFactors: flow.map((t) => t.factor),
    X: null,
    Y: null,
    Z: null,
    E: 0,
    relative: false,
    plane: "G17",
    absoluteCentre: false,
    tower,
    relativeE: false,
    layer: 0,
    line: 0,
    custom: false,
    tool: 0,
    tools: machine.tools,
    feed: 0,
    bed: beds[printer].slice(0, 3),
  };
  const nozzle = nozzleReview(profile, head),
    initial = { ...state };
  const diameters = profile.nozzle_diameter?.split(",").map(Number) ?? [];
  let left = Infinity,
    right = -Infinity,
    front = Infinity,
    back = -Infinity,
    top = 0,
    widest = 0,
    missingWidth = false;
  let unverifiedHeat;
  const warnings = new Set(),
    layers = [],
    heaters = new Map(),
    coldDeposits = new Map();
  const summary = {
    flow,
    flowLayers: [],
    peakFlow: 0,
    peakLayer: 0,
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
    trace,
    layer(index, s) {
      if (layers.length >= 20000) throw Error("Too many layers to review.");
      summary.flowLayers.push({
        peak: 0,
        tool: null,
        line: null,
        over: 0,
        unknown: 0,
      });
      layers.push({
        index,
        state: { ...s, layer: s.layer - 1, line: s.line - 1 },
      });
    },
    unverifiedHeat(op, line) {
      unverifiedHeat ??= "Unverified heater command " + op + " at line " + line;
    },
    heat(bed, t, target, line, command, layer) {
      trace?.heat?.(bed, t, target, line, command, layer);
      const key = bed ? "bed" : "nozzle";
      summary[key] = Math.max(summary[key], target);
      const heater = bed ? "Bed" : "T" + (machine.mmu ? 0 : t);
      heaters.set(heater, {
        heater,
        target,
        line,
        command,
        peak: Math.max(heaters.get(heater)?.peak ?? 0, target),
      });
    },
    warn(m) {
      if (warnings.size < 10) warnings.add(m);
    },
    vertical: nozzle.observe,
    move(x, y, u, v, deposit, arc, s, rate, z) {
      nozzle.observe(x, y, u, v, deposit, arc, s, rate, z);
      if (deposit) {
        if (s.model) {
          const width = s.beadWidth || diameters[s.tool];
          if (!Number.isFinite(width) || width <= 0) missingWidth = true;
          else {
            const radius = width / 2;
            left = Math.min(left, (arc?.minX ?? Math.min(x, u)) - radius);
            right = Math.max(right, (arc?.maxX ?? Math.max(x, u)) + radius);
            front = Math.min(front, (arc?.minY ?? Math.min(y, v)) - radius);
            back = Math.max(back, (arc?.maxY ?? Math.max(y, v)) + radius);
            top = Math.max(top, s.Z, z ?? 0);
            widest = Math.max(widest, width);
          }
        }
        trace?.deposit?.(s);
        summary.extrusions++;
        const tool = flow[s.tool],
          layer = summary.flowLayers[s.layer - 1];
        tool.moves++;
        if (rate === null) {
          tool.unknown++;
          layer.unknown++;
        } else {
          tool.peak = Math.max(tool.peak, rate);
          if (rate > layer.peak)
            Object.assign(layer, { peak: rate, tool: s.tool, line: s.line });
          if (rate > summary.peakFlow) {
            summary.peakFlow = rate;
            summary.peakLayer = s.layer;
          }
          if (tool.limit && rate > tool.limit * 1.01) {
            tool.over++;
            layer.over++;
            layer.firstOver ??= s.line;
          }
        }
        const heater = "T" + (machine.mmu ? 0 : s.tool);
        const target = heaters.get(heater)?.target ?? 0;
        if (target < minimumPrintTarget && !coldDeposits.has(heater)) {
          const reason =
            heater +
            (target === 0
              ? " extrusion without a positive explicit heater target"
              : " extrusion target " +
                target +
                " °C below " +
                minimumPrintTarget +
                " °C") +
            " at layer " +
            s.layer +
            " · line " +
            s.line;
          coldDeposits.set(heater, reason);
          warnings.add(reason);
        }
      }
      if (arc) summary.arcs++;
      summary[deposit ? "print" : "travel"] += arc
        ? arc.length
        : Math.hypot(u - x, v - y);
      summary.maxFeed = Math.max(summary.maxFeed, s.feed);
    },
  });
  if (tower && !state.towerSeen)
    throw Error("No annotated tower extrusion found.");
  if (!summary.extrusions) throw Error("No annotated layer extrusion found.");
  // Combined XY extents and peak model Z above the build plate.
  summary.modelBounds =
    missingWidth || !widest
      ? null
      : {
          sizeMm: [right - left, back - front, top],
          widestMm: widest,
        };
  summary.layers = layers.length;
  summary.heaters = [...heaters.values()];
  summary.uploadBlocks = summary.heaters
    .filter((h) => h.target > 0)
    .map(
      (h) =>
        h.heater +
        " · " +
        h.target +
        " °C at line " +
        h.line +
        " (" +
        h.command +
        ")",
    );
  if (unverifiedHeat) {
    summary.uploadBlocks.push(unverifiedHeat);
    warnings.add(unverifiedHeat);
  }
  summary.uploadBlocks.push(...coldDeposits.values());
  summary.nozzleReview = nozzle.finish((move) =>
    replay(text, initial, { heat() {}, warn() {}, layer() {}, move }),
  );
  const first = summary.nozzleReview.hits[0];
  if (first)
    summary.uploadBlocks.push(
      (first.head
        ? "Head envelope conflict at layer "
        : first.deposit
          ? "Low extrusion at layer "
          : "Low nozzle travel at layer ") +
        first.layer +
        " · line " +
        first.line +
        (first.separation !== undefined
          ? " near extrusion line "
          : " crosses extrusion line ") +
        first.source,
    );
  if (summary.nozzleReview.limited)
    summary.uploadBlocks.push(
      "Nozzle motion review incomplete · complexity limit",
    );
  if (!summary.nozzle)
    summary.uploadBlocks.push("No explicit nozzle heating detected");
  for (const { heater, target: t } of summary.heaters)
    if (t > 0)
      warnings.add(
        heater + " last explicit target " + t + " °C · verify shutdown",
      );
  for (const tool of flow) {
    if (tool.over)
      warnings.add(
        "T" + tool.tool + " · " + tool.over + " moves over flow limit by >1%",
      );
    if (tool.unknown)
      warnings.add(
        "T" + tool.tool + " · flow unavailable for " + tool.unknown + " moves",
      );
  }
  if (!summary.nozzle) warnings.add("No explicit nozzle heating detected");
  function layer(number) {
    if (!Number.isInteger(number) || number < 1 || number > layers.length)
      throw Error("Layer out of range.");
    const { index, state: s } = layers[number - 1];
    const segments = [],
      curved = [],
      rates = [];
    let z = null,
      peakIndex = -1;
    replay(
      text.slice(index, layers[number]?.index ?? text.length),
      { ...s },
      {
        layer() {},
        warn() {},
        heat() {},
        move(x, y, u, v, deposit, arc, p, rate) {
          if (deposit && z === null) z = p.Z;
          if (p.line === summary.flowLayers[number - 1].line)
            peakIndex = segments.length;
          function line(x, y, u, v) {
            if (segments.length >= 600000)
              throw Error("Layer exceeds 100,000 preview segments.");
            segments.push(x, y, u, v, deposit ? p.tool : -1, p.feed);
            curved.push(arc ? 1 : 0);
            rates.push(rate ?? -1);
          }
          if (arc) arc.trace(line);
          else line(x, y, u, v);
        },
      },
    );
    return {
      number,
      peakIndex,
      z,
      curved: new Uint8Array(curved),
      rates: new Float32Array(rates),
      segments: new Float32Array(segments),
    };
  }
  return { layer, summary, warnings: [...warnings] };
}
