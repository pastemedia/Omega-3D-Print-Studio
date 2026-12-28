import { Matrix4, Quaternion, Vector3 } from "three";
import { worldSolid } from "./boolean.mjs";
import { center, orientation } from "./pose.mjs";
import { inspectPair } from "./motion.mjs";

const rad = Math.PI / 180;
function frame(before, after, { index, field, value }) {
  const base = before[index];
  if (
    !Number.isInteger(index) ||
    !base ||
    after.length !== before.length ||
    !["angle", "pitch", "roll"].includes(field) ||
    !Number.isFinite(value)
  )
    throw Error("Invalid rotation request.");
  const start = base[field] ?? 0,
    delta = value - start;
  // ZYX Euler order: pitch follows yaw, roll follows yaw and pitch.
  const axis = new Vector3().setComponent(
    ["roll", "pitch", "angle"].indexOf(field),
    1,
  );
  if (field !== "angle")
    axis.applyQuaternion(
      orientation({
        angle: base.angle,
        pitch: field === "roll" ? base.pitch : 0,
      }),
    );
  const pivot = center(base);
  const moving = before.map(
    (p, i) => i === index || !!(base.group && base.group === p.group),
  );
  const end = new Quaternion().setFromAxisAngle(axis, delta * rad);
  before.forEach((p, i) => {
    const pos = center(p),
      q = orientation(p);
    if (moving[i]) {
      pos.sub(pivot).applyQuaternion(end).add(pivot);
      q.premultiply(end);
    }
    if (
      pos.distanceTo(center(after[i])) > 1e-6 ||
      q.angleTo(orientation(after[i])) > 1e-6
    )
      throw Error(
        "Solved positions differ from a rigid rotation. Check the mates.",
      );
  });
  return {
    pivot,
    axis,
    moving,
    start,
    span: Math.sign(delta) * Math.min(360, Math.abs(delta)),
  };
}

function record(body) {
  if (body.status() !== "NoError" || !(body.volume() > 0))
    throw Error("Rotation check requires closed solids.");
  return { body, box: body.boundingBox() };
}
// Rotation preserves projection onto the axis. Bound the swept cylinder
// with all eight corners, including off-centre assembly members.
function axialBounds(box, { pivot, axis }) {
  let low = Infinity,
    high = -Infinity,
    radius = 0;
  for (let mask = 0; mask < 8; mask++) {
    const v = new Vector3(
      ...box.min.map((x, i) => (mask & (1 << i) ? box.max[i] : x)),
    ).sub(pivot);
    const axial = v.dot(axis);
    low = Math.min(low, axial);
    high = Math.max(high, axial);
    radius = Math.max(radius, v.addScaledVector(axis, -axial).length());
  }
  return { low, high, radius };
}
function checkArc(a, b, frame, budget) {
  const { pivot, axis, start, span } = frame;
  const { radius } = a.bounds;
  const queue = [[0, span]];
  let unresolved = false;
  for (let i = 0; i < queue.length; i++) {
    if (i >= 512 || --budget.left < 0)
      return "Rotation unresolved · check limit";
    const [lo, hi] = queue[i],
      mid = (lo + hi) / 2;
    // Every point lies within this chord distance of its midpoint pose.
    const bound = 2 * radius * Math.sin((Math.abs(hi - lo) * rad) / 4);
    const matrix = new Matrix4()
      .makeTranslation(pivot)
      .multiply(new Matrix4().makeRotationAxis(axis, mid * rad))
      .multiply(new Matrix4().makeTranslation(pivot.clone().negate()));
    const pose = a.body.transform(matrix.elements);
    try {
      const result = inspectPair(record(pose), b, bound + 1e-5);
      if (!result) continue;
      if (result.kind === "Overlap")
        return "Rotation overlaps at " + Number((start + mid).toFixed(6)) + "°";
      if (bound < 0.0001 || Math.abs(hi - lo) < 1e-7) {
        unresolved = true;
        continue;
      }
      queue.push([lo, mid], [mid, hi]);
    } finally {
      pose.delete();
    }
  }
  return unresolved ? "Rotation unresolved · near contact" : null;
}
export function rotationHits(kernel, before, after, request) {
  const motion = frame(before, after, request);
  if (!motion.span || motion.moving.every(Boolean)) return [];
  const owned = [],
    budget = { left: 4096 },
    hits = [];
  try {
    const solids = before.map((p) => {
      const body = worldSolid(kernel, p);
      owned.push(body);
      const item = record(body);
      return { ...item, bounds: axialBounds(item.box, motion) };
    });
    for (let a = 0; a < before.length; a++)
      for (let b = a + 1; b < before.length; b++) {
        if (motion.moving[a] === motion.moving[b]) continue;
        const [x, y] = motion.moving[a]
          ? [solids[a], solids[b]]
          : [solids[b], solids[a]];
        if (
          x.bounds.low > y.bounds.high + 1e-5 ||
          y.bounds.low > x.bounds.high + 1e-5
        )
          continue;
        const path =
          inspectPair(x, y, 0)?.kind === "Overlap"
            ? "Already overlapping at start"
            : checkArc(x, y, motion, budget);
        if (path) hits.push({ a, b, path });
      }
    return hits;
  } finally {
    for (const body of owned) body.delete();
  }
}
