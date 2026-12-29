// Local, first-order freedom at a solved profile. Each row is the
// differential of one scalar constraint with anchored coordinates removed.
function system(f, p) {
  const n = p.length,
    columns = p.map((_, i) => (i && !f.locks?.[i] ? i : -1));
  let count = 0;
  for (let i = 0; i < n; i++)
    if (columns[i] >= 0) {
      columns[i] = count;
      count += 2;
    }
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
  const rows = [];
  function record(name, build) {
    const row = new Float64Array(count);
    const error = build(row);
    rows.push({ row, error, name });
  }
  const length = (i, j) => Math.hypot(p[j][0] - p[i][0], p[j][1] - p[i][1]);
  const direction = (i, j) => Math.atan2(p[j][1] - p[i][1], p[j][0] - p[i][0]);
  f.rules.forEach((rule, i) => {
    const j = (i + 1) % n,
      name = label(i) + label(j);
    const [kind, index = "0", degrees] = rule.split(":");
    const ref = +index,
      last = (ref + 1) % n;
    if (kind.startsWith("Equal") && kind !== "Equal")
      record(name + " Equal", (row) => {
        edge(row, i, j, false);
        edge(row, ref, last, false, -1);
        return length(i, j) - length(ref, last);
      });
    if (kind)
      record(name + " " + kind, (row) => {
        if (kind === "H" || kind === "V") {
          const axis = kind === "H" ? 1 : 0;
          difference(row, i, j, 1 - axis, axis);
          return p[j][axis] - p[i][axis];
        }
        if (kind === "Equal") {
          edge(row, i, j, false);
          edge(row, ref, last, false, -1);
          return length(i, j) - length(ref, last);
        }
        edge(row, i, j, true);
        let target = (ref * Math.PI) / 180;
        if (kind !== "Angle") {
          edge(row, ref, last, true, -1);
          target =
            direction(ref, last) +
            (kind === "Turn"
              ? (+degrees * Math.PI) / 180
              : kind.endsWith("Parallel")
                ? 0
                : Math.PI / 2);
        }
        // Use the closest equivalent orientation only for undirected rules.
        const factor = kind === "Angle" || kind === "Turn" ? 1 : 2;
        const delta = factor * (direction(i, j) - target);
        const scale = length(i, j);
        for (let k = 0; k < count; k++) row[k] *= scale;
        return (scale * Math.atan2(Math.sin(delta), Math.cos(delta))) / factor;
      });
    if (f.lengths[i] && !kind.startsWith("Equal"))
      record(name + " length", (row) => {
        edge(row, i, j, false);
        return length(i, j) - f.lengths[i];
      });
  });
  f.dimensions?.forEach(({ a, b, kind, value }, i) =>
    record("Dimension " + (i + 1), (row) => {
      if (kind === "Distance") {
        edge(row, a, b, false);
        return length(a, b) - value;
      }
      const axis = kind === "ΔX" ? 0 : 1;
      difference(row, a, b, 1 - axis, axis);
      return p[b][axis] - p[a][axis] - value;
    }),
  );
  return { count, columns, rows };
}
export function sketchReview(f, p) {
  const { count, columns, rows } = system(f, p);
  const basis = [],
    dependent = [];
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
  for (const { name, row } of rows) {
    const scale = Math.hypot(...row);
    if (scale) for (let j = 0; j < count; j++) row[j] /= scale;
    const norm = reduce(row);
    if (norm < 1e-7) {
      dependent.push(name);
      continue;
    }
    for (let j = 0; j < count; j++) row[j] /= norm;
    basis.push(row);
  }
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

// Solve the damped normal equations by Cholesky. At most 38 unknowns.
function step({ count: n, rows }, damping) {
  const matrix = Array.from({ length: n }, () => new Float64Array(n));
  const x = new Float64Array(n);
  for (const { row, error } of rows) {
    for (let i = 0; i < n; i++) {
      if (!row[i]) continue;
      x[i] -= row[i] * error;
      for (let j = 0; j <= i; j++) matrix[i][j] += row[i] * row[j];
    }
  }
  for (let i = 0; i < n; i++) {
    matrix[i][i] += damping;
    for (let j = 0; j <= i; j++) {
      let v = matrix[i][j];
      for (let k = 0; k < j; k++) v -= matrix[i][k] * matrix[j][k];
      if (i === j && !(v > 0)) return null;
      matrix[i][j] = i === j ? Math.sqrt(v) : v / matrix[j][j];
    }
    for (let j = 0; j < i; j++) x[i] -= matrix[i][j] * x[j];
    x[i] /= matrix[i][i];
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let j = i + 1; j < n; j++) x[i] -= matrix[j][i] * x[j];
    x[i] /= matrix[i][i];
  }
  return x;
}
export function settleSketch(f, start) {
  const cost = (s) => s.rows.reduce((sum, r) => sum + r.error * r.error, 0);
  let p = start,
    current = system(f, p),
    damping = 1e-6;
  if (!current.count) return null;
  for (let pass = 0; pass < 40; pass++) {
    const score = cost(current);
    if (!Number.isFinite(score)) return null;
    if (score < 1e-22) return p;
    const delta = step(current, damping);
    if (!delta) return null;
    const next = p.map((q, i) => {
      const j = current.columns[i];
      return j < 0 ? q.slice() : [q[0] + delta[j], q[1] + delta[j + 1]];
    });
    const trial = system(f, next);
    if (
      cost(trial) < score &&
      next.every((q) => q.every((v) => Math.abs(v) <= 1000))
    ) {
      current = trial;
      p = next;
      damping = Math.max(1e-12, damping * 0.2);
    } else if ((damping *= 10) > 1e6) return null;
  }
  return null;
}
