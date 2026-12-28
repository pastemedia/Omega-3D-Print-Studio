// Local, first-order freedom at a solved profile. Each row is the
// differential of one scalar constraint with anchored coordinates removed.
export function sketchReview(f, p) {
  const n = p.length,
    columns = p.map((_, i) => (i && !f.locks?.[i] ? i : -1));
  let count = 0;
  for (let i = 0; i < n; i++)
    if (columns[i] >= 0) {
      columns[i] = count;
      count += 2;
    }
  const basis = [],
    dependent = [];
  const label = (i) => String.fromCharCode(65 + i);
  function add(row, i, x, y) {
    const c = columns[i];
    if (c >= 0) {
      row[c] += x;
      row[c + 1] += y;
    }
  }
  function difference(row, a, b, x, y) {
    add(row, a, -x, -y);
    add(row, b, x, y);
  }
  function edge(row, a, b, angle, sign = 1) {
    const x = p[b][0] - p[a][0],
      y = p[b][1] - p[a][1];
    const size = Math.hypot(x, y);
    if (!size) return;
    if (angle)
      difference(
        row,
        a,
        b,
        (-sign * y) / (size * size),
        (sign * x) / (size * size),
      );
    else difference(row, a, b, (sign * x) / size, (sign * y) / size);
  }
  function reduce(row) {
    // Reorthogonalize to suppress numerical residue in closed loops.
    for (let pass = 0; pass < 2; pass++)
      for (const v of basis) {
        let d = 0;
        for (let j = 0; j < count; j++) d += row[j] * v[j];
        for (let j = 0; j < count; j++) row[j] -= d * v[j];
      }
    return Math.hypot(...row);
  }
  function record(name, build) {
    const row = new Float64Array(count);
    build(row);
    const scale = Math.hypot(...row);
    if (scale) for (let j = 0; j < count; j++) row[j] /= scale;
    const norm = reduce(row);
    if (norm < 1e-7) {
      dependent.push(name);
      return;
    }
    for (let j = 0; j < count; j++) row[j] /= norm;
    basis.push(row);
  }
  f.rules.forEach((rule, i) => {
    const j = (i + 1) % n,
      name = label(i) + label(j);
    const [kind, ref = "0"] = rule.split(":");
    if (kind)
      record(name + " " + kind, (row) => {
        if (kind === "H") difference(row, i, j, 0, 1);
        else if (kind === "V") difference(row, i, j, 1, 0);
        else {
          edge(row, i, j, kind !== "Equal");
          if (kind !== "Angle")
            edge(row, +ref, (+ref + 1) % n, kind !== "Equal", -1);
        }
      });
    if (f.lengths[i] && kind !== "Equal")
      record(name + " length", (row) => edge(row, i, j, false));
  });
  f.dimensions?.forEach(({ a, b, kind }, i) =>
    record("Dimension " + (i + 1), (row) => {
      if (kind === "Distance") edge(row, a, b, false);
      else difference(row, a, b, kind === "ΔX" ? 1 : 0, kind === "ΔY" ? 1 : 0);
    }),
  );
  const axes = columns.map((c) => {
    if (c < 0) return "";
    return ["X", "Y"]
      .filter((_, k) => {
        const row = new Float64Array(count);
        row[c + k] = 1;
        return reduce(row) > 1e-7;
      })
      .join("");
  });
  return { freedom: count - basis.length, axes, dependent };
}
