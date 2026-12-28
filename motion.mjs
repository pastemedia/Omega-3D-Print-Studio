import { Matrix4, Vector3 } from "three";
import { worldSolid } from "./boolean.mjs";
import { valid } from "./model.mjs";
import { center, orientation } from "./pose.mjs";

export function motionFrame(parts, options) {
  const { index, axis, mode, local, group, offset, travel, steps, clearance } =
    options;
  const base = parts[index];
  if (
    !base ||
    !Number.isInteger(index) ||
    !["X", "Y", "Z"].includes(axis) ||
    !["Static", "Slide", "Hinge"].includes(mode) ||
    !Number.isFinite(travel) ||
    Math.abs(travel) > 1000 ||
    !Number.isInteger(steps) ||
    steps < 1 ||
    steps > 120 ||
    !Number.isFinite(clearance) ||
    clearance < 0 ||
    clearance > 20 ||
    !Array.isArray(offset) ||
    offset.length !== 3 ||
    !offset.every((v) => Number.isFinite(v) && Math.abs(v) <= 1000)
  )
    throw Error(
      "Check the motion range, pivot, intervals (1–120) and clearance (0–20 mm).",
    );
  const direction = new Vector3().setComponent("XYZ".indexOf(axis), 1);
  const pivot = new Vector3(...offset);
  if (local) {
    const q = orientation(base);
    direction.applyQuaternion(q);
    pivot.applyQuaternion(q);
  }
  pivot.add(center(base));
  const moving = parts.map(
    (p, i) =>
      mode !== "Static" &&
      (i === index || !!(group && base.group && p.group === base.group)),
  );
  if (parts.length < 2 || moving.every(Boolean))
    throw Error("Include a stationary body or choose selected body only.");
  const transform = (value) => {
    if (mode === "Static") return new Matrix4();
    if (mode === "Slide")
      return new Matrix4().makeTranslation(
        direction.clone().multiplyScalar(value),
      );
    return new Matrix4()
      .makeTranslation(pivot)
      .multiply(
        new Matrix4().makeRotationAxis(direction, (value * Math.PI) / 180),
      )
      .multiply(new Matrix4().makeTranslation(pivot.clone().negate()));
  };
  return { moving, pivot, direction, transform };
}

function boundsGap(a, b) {
  let sum = 0;
  for (let i = 0; i < 3; i++)
    sum += Math.max(0, a.min[i] - b.max[i], b.min[i] - a.max[i]) ** 2;
  return Math.sqrt(sum);
}

export function inspectPair(a, b, clearance, capture) {
  const eps = 1e-6;
  const lower = boundsGap(a.box, b.box);
  if (lower > clearance + eps) return;
  if (lower === 0) {
    const intersection = a.body.intersect(b.body);
    try {
      const volume = intersection.volume();
      if (!Number.isFinite(volume) || volume < -eps)
        throw Error("Unreliable intersection. Inspect source geometry.");
      if (volume > eps) {
        const hit = { kind: "Overlap", volume, gap: 0 };
        if (capture) hit.region = capture(intersection);
        return hit;
      }
    } finally {
      intersection.delete();
    }
  }
  const gap = a.body.minGap(b.body, Math.max(clearance, 0.001));
  if (!Number.isFinite(gap)) throw Error("Unable to measure gap.");
  if (gap <= eps || gap < clearance - eps)
    return { kind: gap <= eps ? "Contact" : "Clearance", gap, volume: 0 };
}

export function study(kernel, project, options, progress = () => {}) {
  if (!valid(project)) throw Error("Invalid project.");
  const { moving, transform } = motionFrame(project.parts, options);
  const { mode, travel, steps, clearance } = options;
  const frames = mode === "Static" ? 1 : steps + 1;
  const pairs = [];
  moving.forEach((m, i) => {
    for (let j = i + 1; j < moving.length; j++)
      if (mode === "Static" || m !== moving[j]) pairs.push([i, j]);
  });
  if (pairs.length * frames > 50000)
    throw Error("Reduce intervals or the number of bodies.");
  const owned = [];
  const capture = (body, list) => {
    list.push(body);
    if (body.isEmpty() || !(body.volume() > 0))
      throw Error("Check for empty or inverted bodies.");
    return { body, box: body.boundingBox() };
  };
  try {
    const solids = project.parts.map((o) =>
      capture(worldSolid(kernel, o), owned),
    );
    const samples = [];
    for (let i = 0; i < frames; i++) {
      const temp = [];
      try {
        const value = mode === "Static" ? 0 : (travel * i) / steps;
        const matrix = transform(value).elements;
        const bodies = solids.map((s, j) =>
          i && moving[j] ? capture(s.body.transform(matrix), temp) : s,
        );
        const issues = [];
        for (const [a, b] of pairs) {
          const hit = inspectPair(bodies[a], bodies[b], clearance);
          if (hit) issues.push({ a, b, ...hit });
        }
        samples.push({ value, issues });
        progress(i + 1, frames);
      } finally {
        for (const body of temp) body.delete();
      }
    }
    return { samples, pairs: pairs.length };
  } finally {
    for (const body of owned) body.delete();
  }
}
export function csvReport(result, options) {
  const rows = [
    "mode,axis,frame,travel,clearance_mm,sample,position,body_a,body_b,result,gap_mm,overlap_mm3,selected_body,move_group,pivot_dx_mm,pivot_dy_mm,pivot_dz_mm,units",
  ];
  result.samples.forEach(({ value, issues }, i) => {
    for (const hit of issues.length ? issues : [null]) {
      rows.push(
        [
          options.mode,
          options.axis,
          options.local ? "local" : "world",
          options.travel,
          options.clearance,
          i,
          value,
          hit ? hit.a + 1 : "",
          hit ? hit.b + 1 : "",
          hit?.kind ?? "Clear",
          hit?.gap ?? "",
          hit?.volume ?? "",
          options.index + 1,
          options.group ? 1 : 0,
          ...options.offset,
          options.mode === "Hinge" ? "deg" : "mm",
        ].join(","),
      );
    }
  });
  return rows.join("\r\n") + "\r\n";
}
