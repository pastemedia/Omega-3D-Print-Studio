import { worldSolid } from "./boolean.mjs";
import { inspectPair } from "./motion.mjs";

// Classify the two states independently. A tangent contact has zero volume.
export function fitChange(before, after) {
  if (before?.kind === "Overlap" && after?.kind === "Overlap") {
    const diff = after.volume - before.volume;
    if (Math.abs(diff) <= 1e-6) return "Existing overlap";
    return diff > 0 ? "Increased overlap" : "Reduced overlap";
  }
  if (after?.kind === "Overlap") return "New overlap";
  if (before?.kind === "Overlap") return "Overlap removed";
  if (!after) return "Cleared";
  if (after.kind === "Contact")
    return before?.kind === "Contact" ? "Contact" : "New contact";
  return "Below clearance";
}

// Only the selected pair needs display geometry. Keep bulk checks numeric.
function region(body) {
  if (body.numTri() > 1000000)
    throw Error("Intersection exceeds the display limit.");
  const { vertProperties, triVerts, numProp } = body.getMesh();
  const positions = new Float32Array(triVerts.length * 3);
  for (let i = 0; i < triVerts.length; i++) {
    const start = triVerts[i] * numProp;
    for (let j = 0; j < 3; j++)
      positions[3 * i + j] = vertProperties[start + j];
  }
  return positions;
}
export function compareFits(kernel, { parts, pairs, clearance, isolate }) {
  const capture = isolate ? region : undefined;
  if (!Number.isFinite(clearance) || clearance < 0 || clearance > 20)
    throw Error("Use a clearance from 0 to 20 mm.");
  const bodies = new Map();
  function get(part) {
    if (!bodies.has(part)) {
      const body = worldSolid(kernel, part);
      const record = { body };
      bodies.set(part, record);
      if (body.isEmpty() || !(body.volume() > 0))
        throw Error("Expected a closed, outward-facing body.");
      record.box = body.boundingBox();
    }
    return bodies.get(part);
  }
  try {
    const rows = [];
    for (const [a, b] of pairs) {
      const [x, u] = parts[a],
        [y, v] = parts[b];
      const before = inspectPair(get(x), get(y), clearance, capture);
      const after =
        x === u && y === v
          ? before
          : inspectPair(get(u), get(v), clearance, capture);
      if (before || after)
        rows.push({ a, b, before, after, change: fitChange(before, after) });
    }
    return rows.sort((a, b) => (b.after?.volume ?? 0) - (a.after?.volume ?? 0));
  } finally {
    for (const { body } of bodies.values()) body.delete();
  }
}

// Send only bodies whose bounds could touch in at least one state.
export function fitRequest(original, stage, boxes, clearance) {
  const pairs = [],
    parts = {};
  for (let a = 0; a < original.length; a++)
    for (let b = a + 1; b < original.length; b++) {
      if (
        !boxes.some((frame) =>
          frame[a]
            .clone()
            .expandByScalar(clearance + 1e-6)
            .intersectsBox(frame[b]),
        )
      )
        continue;
      pairs.push([a, b]);
      for (const i of [a, b])
        parts[i] ??= [
          original[i],
          stage.changed[i] || stage.moved[i] ? stage.parts[i] : original[i],
        ];
    }
  return { parts, pairs, clearance };
}

// A clear pair can be discarded by the bounds test. Do not invent a gap.
export function fitCsv(count, rows, minimum) {
  const hits = new Map(rows.map((r) => [r.a * count + r.b, r.after]));
  const out = ["part_a,part_b,minimum_mm,result,gap_mm,overlap_mm3"];
  for (let a = 0; a < count; a++)
    for (let b = a + 1; b < count; b++) {
      const hit = hits.get(a * count + b);
      out.push(
        [
          a + 1,
          b + 1,
          minimum,
          hit?.kind ?? "Clear",
          hit?.gap ?? "",
          hit?.volume ?? 0,
        ].join(","),
      );
    }
  return out.join("\r\n") + "\r\n";
}
