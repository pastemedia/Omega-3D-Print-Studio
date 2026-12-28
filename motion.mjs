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
  const { moving, transform, pivot, direction } = motionFrame(
    project.parts,
    options,
  );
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
    // A sphere around the pivot encloses every point of each moving
    // body throughout rotation, including all members of a rigid group.
    const radii = solids.map(({ box }) =>
      Math.hypot(
        ...pivot
          .toArray()
          .map((v, i) =>
            Math.max(Math.abs(box.min[i] - v), Math.abs(box.max[i] - v)),
          ),
      ),
    );
    const evaluate = (value, halfSpan = 0) => {
      const temp = [];
      try {
        const matrix = transform(value).elements;
        const bodies = solids.map((s, j) =>
          value && moving[j] ? capture(s.body.transform(matrix), temp) : s,
        );
        // Translation sweeps each box only along its travel direction.
        // Reject wide lateral misses before asking the kernel for a gap.
        const swept =
          halfSpan && mode === "Slide"
            ? bodies.map(({ box }, i) =>
                moving[i]
                  ? {
                      min: box.min.map(
                        (x, d) =>
                          x - halfSpan * Math.abs(direction.getComponent(d)),
                      ),
                      max: box.max.map(
                        (x, d) =>
                          x + halfSpan * Math.abs(direction.getComponent(d)),
                      ),
                    }
                  : box,
              )
            : null;
        const issues = [];
        let uncertain = false,
          possibleOverlap = false;
        for (const [a, b] of pairs) {
          if (swept && boundsGap(swept[a], swept[b]) > clearance + 0.00001)
            continue;
          // Distance to the fixed body can shrink by at most the path
          // length from the midpoint. Leave slack for kernel tolerances.
          const reach =
            mode === "Hinge"
              ? (radii[moving[a] ? a : b] * halfSpan * Math.PI) / 180
              : halfSpan;
          const hit = inspectPair(
            bodies[a],
            bodies[b],
            halfSpan ? clearance + reach + 0.00001 : clearance,
          );
          if (!hit) continue;
          if (hit.gap <= reach + 0.00001) possibleOverlap = true;
          if (hit.kind === "Clearance" && hit.gap >= clearance - 1e-6)
            uncertain = true;
          else issues.push({ a, b, ...hit });
        }
        return { value, issues, uncertain, possibleOverlap };
      } finally {
        for (const body of temp) body.delete();
      }
    };
    const samples = [];
    for (let i = 0; i < frames; i++) {
      const { value, issues } = evaluate(
        mode === "Static" ? 0 : (travel * i) / steps,
      );
      samples.push({ value, issues });
      progress(i + 1, frames);
    }
    const result = { samples, pairs: pairs.length };
    if (!options.adaptive || mode === "Static") return result;
    const intervals = [];
    let probes = 0;
    const limit = Math.min(1024, Math.floor(50000 / pairs.length) - frames);
    const overlaps = (sample) =>
      sample.issues.some((hit) => hit.kind === "Overlap");
    function search(a, b) {
      const endpoint = a.issues.length || b.issues.length;
      if (overlaps(a) || overlaps(b)) return { state: "Endpoint overlap" };
      if (a.value === b.value)
        return { state: endpoint ? "Endpoint flagged" : "Separated" };
      // Breadth first so persistent contact on one half cannot consume
      // the full search before the other half gets a midpoint check.
      const queue = [[a.value, b.value, 0]];
      let warning,
        limited = false;
      for (let i = 0; i < queue.length; i++) {
        if (probes >= limit || i >= 128) {
          limited = true;
          break;
        }
        const [start, end, depth] = queue[i];
        probes++;
        const mid = evaluate((start + end) / 2, Math.abs(end - start) / 2);
        const sample = { value: mid.value, issues: mid.issues };
        if (overlaps(mid)) return { state: "Detected", sample, outside: start };
        if (mid.issues.length && !endpoint) warning ??= sample;
        if (!(endpoint || warning ? mid.possibleOverlap : mid.uncertain))
          continue;
        if (depth >= 15) {
          limited = true;
          continue;
        }
        queue.push([start, mid.value, depth + 1], [mid.value, end, depth + 1]);
      }
      return {
        state: limited
          ? "Unresolved"
          : warning
            ? "Detected"
            : endpoint
              ? "Endpoint flagged"
              : "Separated",
        sample: warning,
      };
    }
    // Refine the first observed transition before later intervals use
    // the remaining budget. The left edge of a queued span was already
    // checked, so reuse it as the nearest known non-overlapping pose.
    let found = overlaps(samples[0]);
    function refine(sample, outside) {
      if (found || !overlaps(sample)) return;
      found = true;
      let inside = sample.value;
      while (probes < limit && Math.abs(inside - outside) > 0.001) {
        probes++;
        const value = (outside + inside) / 2;
        if (overlaps(evaluate(value))) inside = value;
        else outside = value;
      }
      sample.entry = { outside, inside };
    }
    const timeline = [samples[0]];
    for (let i = 1; i < frames; i++) {
      const a = samples[i - 1],
        b = samples[i];
      const finding = search(a, b);
      const interval = { start: a.value, end: b.value, state: finding.state };
      intervals.push(interval);
      timeline.at(-1).interval = interval;
      if (finding.sample) {
        refine(finding.sample, finding.outside ?? a.value);
        timeline.push(finding.sample);
      }
      refine(b, a.value);
      timeline.push(b);
    }
    return { ...result, samples: timeline, intervals, probes };
  } finally {
    for (const body of owned) body.delete();
  }
}
export function csvReport(result, options) {
  const rows = [
    "mode,axis,frame,travel,clearance_mm,sample,position,body_a,body_b,result,gap_mm,overlap_mm3,selected_body,move_group,pivot_dx_mm,pivot_dy_mm,pivot_dz_mm,units" +
      (result.intervals
        ? ",interval_end,interval_status,nonoverlap_position,overlap_position"
        : ""),
  ];
  result.samples.forEach(({ value, issues, interval, entry }, i) => {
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
          ...(result.intervals
            ? [
                interval?.end ?? "",
                interval?.state ?? "",
                entry?.outside ?? "",
                entry?.inside ?? "",
              ]
            : []),
        ].join(","),
      );
    }
  });
  return rows.join("\r\n") + "\r\n";
}
