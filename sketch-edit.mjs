import { solve } from "./design.mjs";
const keys = ["points", "rules", "lengths", "locks", "dimensions"];
export function sketchSnapshot(f) {
  return structuredClone(Object.fromEntries(keys.map((k) => [k, f[k]])));
}

// Vertex ids here refer to the old polygon. An edge survives only when
// both of its original vertices remain consecutive in the same order.
export function editVertex(f, action, i) {
  const n = f.points.length,
    insert = action === "insert";
  if (
    (!insert && action !== "remove") ||
    !Number.isInteger(i) ||
    i < 0 ||
    i >= n
  )
    throw Error("Choose a sketch edge or vertex.");
  if ((insert && n >= 20) || (!insert && n <= 3))
    throw Error("Sketch needs 3–20 vertices.");
  let points;
  try {
    points = solve(f);
  } catch {
    // Allow deletion as a repair step for invalid or conflicting sketches.
    points = f.points.map((p) => p.slice());
  }
  const ids = points.map((_, j) => j);
  let added;
  if (insert) {
    const [x, y] = points[i],
      [u, v] = points[(i + 1) % n];
    added = [(x + u) / 2 + (v - y) / 4, (y + v) / 2 + (x - u) / 4];
    if (!added.every((v) => Number.isFinite(v) && Math.abs(v) <= 1000))
      throw Error(
        "Adjust the edge so the new vertex fits the coordinate range.",
      );
    ids.splice(i + 1, 0, -1);
  } else ids.splice(i, 1);
  const index = points.map((_, j) => ids.indexOf(j));
  const survives = (j) =>
    index[j] >= 0 && ids[(index[j] + 1) % ids.length] === (j + 1) % n;
  const cleared = [];
  const name = (j) => String.fromCharCode(65 + j);
  if (!insert && (i === 0 || f.locks?.[i])) cleared.push(name(i) + " pin");
  const rules = ids.map((j) => {
    if (j < 0 || !survives(j)) return "";
    const rule = f.rules[j];
    const [kind, ref = "0", turn] = rule.split(":");
    if (
      ![
        "Equal",
        "EqualParallel",
        "EqualPerpendicular",
        "Parallel",
        "Perpendicular",
        "Turn",
      ].includes(kind)
    )
      return rule;
    if (!survives(+ref)) return "";
    return kind + ":" + index[+ref] + (kind === "Turn" ? ":" + turn : "");
  });
  const lengths = ids.map((j, k) =>
    j < 0 || !survives(j) || (!rules[k] && f.rules[j].startsWith("Equal"))
      ? 0
      : f.lengths[j],
  );
  for (let j = 0; j < n; j++) {
    const edge = name(j) + name((j + 1) % n);
    if (f.rules[j] && !rules[index[j]])
      cleared.push(edge + " " + f.rules[j].split(":")[0]);
    if (f.lengths[j] && !f.rules[j].startsWith("Equal") && !survives(j))
      cleared.push(edge + " length");
  }
  const dimensions = [];
  for (const [number, d] of (f.dimensions ?? []).entries()) {
    const a = index[d.a],
      b = index[d.b];
    if (a < 0 || b < 0) cleared.push("Dimension " + (number + 1));
    else dimensions.push({ ...d, a, b });
  }
  return {
    cleared,
    profile: {
      points: ids.map((j) => (j < 0 ? added : points[j])),
      rules,
      lengths,
      locks: ids.map((j, k) => !k || (j >= 0 && !!f.locks?.[j])),
      dimensions,
    },
  };
}
