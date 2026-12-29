import { toolFrame } from "./feature-tools.mjs";
import {
  Plane,
  makeCompound,
  makePolygon,
  makeSolid,
  drawRoundedRectangle,
  drawCircle,
  Sketcher,
  makeBox,
  makeCylinder,
  measureVolume,
} from "replicad";
import { validateFeature } from "./design.mjs";
// A vertical bore in an extruded sketch can remove at most its cylinder
// volume. Batch only separated cylinders and verify the full volume sum.
function batchBores(f, body) {
  if (f.type !== "Sketch" || !f.operations?.length) return;
  const holes = [];
  let consumed = 0;
  for (const op of f.operations) {
    if (
      !op.enabled ||
      op.kind !== "Hole" ||
      (op.section && op.section !== "Circle") ||
      op.tilt
    )
      break;
    for (const {
      point: [x, y],
    } of toolFrame(op, f.height)) {
      const r = op.diameter / 2;
      if (holes.some((h) => Math.hypot(h.x - x, h.y - y) <= r + h.r + 1e-6))
        return;
      holes.push({ x, y, r });
    }
    consumed++;
  }
  if (holes.length < 3) return;
  let compound, next;
  const tools = [];
  try {
    for (const { x, y, r } of holes)
      tools.push(makeCylinder(r, f.height + 2, [x, y, -1]));
    compound = makeCompound(tools);
    tools.length = 0; // makeCompound consumes its inputs
    next = body.cut(compound);
    const solids = next.solids;
    for (const solid of solids) solid.delete();
    if (solids.length !== 1) return;
    const expected = holes.reduce(
      (sum, h) => sum + Math.PI * h.r * h.r * f.height,
      0,
    );
    const volume = measureVolume(next);
    const tolerance = Math.min(
      1e-5,
      Math.PI * Math.min(...holes.map((h) => h.r)) ** 2 * f.height * 1e-4,
    );
    if (
      volume > 0 &&
      Math.abs(measureVolume(body) - volume - expected) < tolerance
    ) {
      const result = { body: next, volume, consumed };
      next = undefined;
      return result;
    }
  } catch {
    // Replay serially for precise errors on an individual member.
  } finally {
    next?.delete();
    compound?.delete();
    for (const tool of tools) tool.delete();
  }
}
export function buildShape(f) {
  const solved = validateFeature(f);
  let body = baseShape(f, solved);
  const batch = batchBores(f, body);
  if (batch) {
    body.delete();
    body = batch.body;
  }
  let volume = batch?.volume;
  for (const [i, op] of (f.operations ?? []).entries()) {
    if (!op.enabled || i < batch?.consumed) continue;
    let member = 0;
    try {
      const box = body.boundingBox;
      const bounds = box.bounds;
      box.delete();
      const boss = op.kind === "Boss";
      volume ??= measureVolume(body);
      // Freeze the plane for a pattern. New bosses must not raise subsequent copies.
      for (const frame of toolFrame(op, bounds[1][2])) {
        member++;
        let tool, next;
        try {
          tool = operationTool(op, frame, bounds);
          next = boss ? body.fuse(tool) : body.cut(tool);
          const solids = next.solids;
          const count = solids.length;
          for (const solid of solids) solid.delete();
          if (count !== 1) throw Error("Keep one connected solid.");
          const after = measureVolume(next);
          if (
            !Number.isFinite(after) ||
            after <= 0 ||
            !((after - volume) * (boss ? 1 : -1) > 1e-7)
          )
            throw Error(
              "Operation misses the body or repeats an existing cut.",
            );
          volume = after;
          body.delete();
          body = next;
          next = undefined;
        } finally {
          tool?.delete();
          next?.delete();
        }
      }
    } catch (error) {
      body.delete();
      throw Error(
        "Operation " +
          (i + 1) +
          " (" +
          op.kind +
          (op.pattern ? ", member " + member : "") +
          "): " +
          (error.message || "Boolean failed. Check dimensions."),
      );
    }
  }
  return body;
}
function operationTool(op, { point, normal, axis }, bounds) {
  let lo = op.kind === "Boss" ? 0 : -op.depth,
    hi = op.kind === "Boss" ? op.depth : op.z === undefined ? 1 : 0;
  if (op.kind === "Hole") {
    // Project all bounding-box extrema along the actual drill direction.
    lo = -1;
    hi = 1;
    for (let j = 0; j < 3; j++) {
      const a = (bounds[0][j] - point[j]) * normal[j],
        b = (bounds[1][j] - point[j]) * normal[j];
      lo += Math.min(a, b);
      hi += Math.max(a, b);
    }
  }
  const start = point.map((v, i) => v + lo * normal[i]);
  if (!op.section || op.section === "Circle")
    return makeCylinder(op.diameter / 2, hi - lo, start, normal);
  const plane = new Plane(start, axis, normal);
  try {
    return drawRoundedRectangle(
      op.span,
      op.diameter,
      op.section === "Slot" ? op.diameter / 2 : 0,
    )
      .sketchOnPlane(plane)
      .extrude(hi - lo);
  } finally {
    plane.delete();
  }
}
function baseShape(f, solved) {
  if (f.type === "Sketch") {
    const [first, ...rest] = solved,
      s = new Sketcher("XY").movePointerTo(first);
    for (const point of rest) s.lineTo(point);
    const body = s.close().extrude(f.height);
    return f.round ? body.fillet(f.round, (q) => q.inDirection("Z")) : body;
  }
  if (f.type === "Fillet") {
    const box = makeBox([0, 0, 0], [f.width, f.depth, f.height]);
    if (f.group === "All") return box.fillet(f.radius);
    if (f.group === "Vertical")
      return box.fillet(
        f.radius === f.end ? f.radius : [f.radius, f.end],
        (q) => q.inDirection("Z"),
      );
    return box.fillet(f.radius, (q) =>
      q.inPlane("XY", f.group === "Top" ? f.height : 0),
    );
  }
  if (f.type === "Sweep") {
    const rail = new Sketcher("XZ")
      .movePointerTo([0, 0])
      .cubicBezierCurveTo(
        [f.span, f.height],
        [0, f.reach],
        [f.span, f.height - f.reach],
      )
      .done();
    return rail.sweepSketch((plane) =>
      (f.section === "Circle"
        ? drawCircle(f.diameter / 2)
        : drawRoundedRectangle(f.diameter, f.diameter)
      ).sketchOnPlane(plane),
    );
  }
  function section(t, scale) {
    const w = (f.width * (1 - t) + f.topWidth * t) * scale,
      d = (f.depth * (1 - t) + f.topDepth * t) * scale;
    return drawRoundedRectangle(w, d, f.corner * scale)
      .rotate(t * f.twist)
      .sketchOnPlane("XY", [t * f.shift, 0, t * f.height]);
  }
  return section(0, 1).loftWith([section(0.5, f.waist / 100), section(1, 1)], {
    ruled: f.ruled,
  });
}
export function tessellate(f) {
  return trianglesOf(buildShape(f));
}
function trianglesOf(shape) {
  try {
    const { vertices, triangles } = shape.mesh({
      tolerance: 0.04,
      angularTolerance: 0.24,
    });
    if (!triangles.length || triangles.length > 300000)
      throw Error("Surface is too complex. Reduce twist or curvature.");
    const points = new Float32Array(triangles.length * 3);
    for (let i = 0; i < triangles.length; i++) {
      const j = triangles[i] * 3;
      points[3 * i] = vertices[j];
      points[3 * i + 1] = vertices[j + 1];
      points[3 * i + 2] = vertices[j + 2];
    }
    return points;
  } finally {
    shape.delete();
  }
}
export function edgeSession({ feature, points }) {
  let shape;
  if (feature) shape = buildShape(feature);
  else {
    if (!points?.length || points.length % 9)
      throw Error("Select a triangulated solid.");
    const faces = [];
    for (let i = 0; i < points.length; i += 9)
      faces.push(
        makePolygon(
          [0, 3, 6].map((j) => Array.from(points.slice(i + j, i + j + 3))),
        ),
      );
    shape = makeSolid(faces).simplify();
  }
  const edges = shape.edges;
  return {
    close() {
      for (const edge of edges) edge.delete();
      shape.delete();
    },
    run({ chosen, radius, radii = {} }) {
      if (!chosen)
        return {
          lines: edges.map((e) =>
            Array.from({ length: e.geomType === "LINE" ? 2 : 33 }, (_, i) =>
              e.pointAt(i / (e.geomType === "LINE" ? 1 : 32)).toTuple(),
            ),
          ),
        };
      if (
        !chosen.length ||
        new Set(chosen).size !== chosen.length ||
        chosen.some((i) => !Number.isInteger(i) || !edges[i])
      )
        throw Error("Choose valid edges.");
      const targets = chosen.map((i) => {
        const [start, end] = radii[i] ?? [radius, radius];
        if (![start, end].every((r) => Number.isFinite(r) && r > 0))
          throw Error("Both radii must be positive.");
        return { edge: edges[i], value: start === end ? start : [start, end] };
      });
      return {
        points: trianglesOf(
          shape.fillet(
            (e) => targets.find((t) => t.edge.isSame(e))?.value ?? null,
          ),
        ),
      };
    },
  };
}
export function edgeJob(job) {
  const session = edgeSession(job);
  try {
    return session.run(job);
  } finally {
    session.close();
  }
}
