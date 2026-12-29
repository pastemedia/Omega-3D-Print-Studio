// Operation coordinates are in the unplaced CAD body's local frame.
const allowed = new Set([
  "kind",
  "enabled",
  "x",
  "y",
  "diameter",
  "depth",
  "section",
  "span",
  "spin",
  "z",
  "tilt",
  "azimuth",
  "pattern",
  "count",
  "du",
  "dv",
  "radius",
  "sweep",
]);
export function checkOperation(op, index) {
  const valid = (key, lo = -1000, hi = 1000) =>
    Number.isFinite(op[key]) && op[key] >= lo && op[key] <= hi;
  const requireField = (condition, reason) => {
    if (!condition) throw Error("Operation " + (index + 1) + ": " + reason);
  };
  requireField(
    op &&
      Object.keys(op).every((k) => allowed.has(k)) &&
      ["Hole", "Pocket", "Boss"].includes(op.kind) &&
      typeof op.enabled === "boolean" &&
      valid("x") &&
      valid("y") &&
      valid("diameter", 0.1) &&
      valid("depth", 0.1),
    "Check coordinates, diameter and depth.",
  );
  if ("section" in op)
    requireField(
      ["Circle", "Rectangle", "Slot"].includes(op.section),
      "Invalid section.",
    );
  if (op.section === "Rectangle" || op.section === "Slot")
    requireField(
      valid("span", 0.1) && (op.section !== "Slot" || op.span > op.diameter),
      "Check section size. A slot must be longer than its width.",
    );
  if ("z" in op || "tilt" in op || "azimuth" in op)
    requireField(
      valid("z") && valid("tilt", -180, 180) && valid("azimuth", -360, 360),
      "Check tool origin and direction.",
    );
  if ("spin" in op)
    requireField(valid("spin", -360, 360), "Check section rotation.");
  if ("pattern" in op) {
    requireField(
      ["Linear", "Polar"].includes(op.pattern) &&
        Number.isInteger(op.count) &&
        valid("count", 2, 64),
      "Use 2 to 64 pattern members.",
    );
    if (op.pattern === "Linear")
      requireField(
        valid("du") && valid("dv") && Math.hypot(op.du, op.dv) >= 0.001,
        "Set a nonzero pattern step.",
      );
    else
      requireField(
        valid("radius", 0.1) &&
          valid("sweep", -360, 360) &&
          Math.abs(op.sweep) >= 0.01,
        "Check polar radius and sweep.",
      );
  }
  for (const key of ["span", "count", "du", "dv", "radius", "sweep"])
    if (key in op) requireField(valid(key), "Invalid " + key + ".");
  return op.pattern ? op.count : 1;
}
const rad = Math.PI / 180;
export function toolFrame(op, top) {
  const t = (op.tilt ?? 0) * rad,
    a = (op.azimuth ?? 0) * rad;
  const u = [
    Math.cos(t) * Math.cos(a),
    Math.cos(t) * Math.sin(a),
    -Math.sin(t),
  ];
  const v = [-Math.sin(a), Math.cos(a), 0];
  const normal = [
    Math.sin(t) * Math.cos(a),
    Math.sin(t) * Math.sin(a),
    Math.cos(t),
  ];
  const point = [op.x, op.y, op.z ?? Math.round(top * 1e6) / 1e6];
  return Array.from({ length: op.pattern ? op.count : 1 }, (_, i) => {
    const full = Math.abs(op.sweep) === 360;
    const angle =
      op.pattern === "Polar"
        ? (i * op.sweep * rad) / (full ? op.count : op.count - 1)
        : 0;
    const x =
      op.pattern === "Polar" ? op.radius * Math.cos(angle) : i * (op.du ?? 0);
    const y =
      op.pattern === "Polar" ? op.radius * Math.sin(angle) : i * (op.dv ?? 0);
    const spin = angle + (op.spin ?? 0) * rad;
    return {
      point: point.map((val, j) => val + x * u[j] + y * v[j]),
      normal,
      axis: u.map((val, j) => Math.cos(spin) * val + Math.sin(spin) * v[j]),
    };
  });
}
