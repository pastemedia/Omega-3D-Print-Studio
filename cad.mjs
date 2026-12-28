import {
  makePolygon,
  makeSolid,
  drawRoundedRectangle,
  drawCircle,
  Sketcher,
  makeBox,
  makeCylinder,
  measureVolume,
} from "replicad";
import { solve, validateFeature } from "./design.mjs";
export function buildShape(f) {
  validateFeature(f);
  let body = baseShape(f);
  for (const [i, op] of (f.operations ?? []).entries()) {
    if (!op.enabled) continue;
    let tool, next;
    try {
      const box = body.boundingBox;
      const [[, , bottom], [, , top]] = box.bounds;
      box.delete();
      const boss = op.kind === "Boss";
      const z = boss
        ? Math.round(top * 1e6) / 1e6
        : op.kind === "Hole"
          ? bottom - 1
          : top - op.depth;
      const end = boss ? top + op.depth : top + 1;
      tool = makeCylinder(op.diameter / 2, end - z, [op.x, op.y, z]);
      next = boss ? body.fuse(tool) : body.cut(tool);
      const solids = next.solids;
      const count = solids.length;
      for (const solid of solids) solid.delete();
      if (count !== 1) throw Error("Keep one connected solid.");
      const change =
        (measureVolume(next) - measureVolume(body)) * (boss ? 1 : -1);
      if (!(change > 1e-7))
        throw Error("Operation misses the body or repeats an existing cut.");
    } catch (error) {
      next?.delete();
      throw Error(
        "Operation " +
          (i + 1) +
          " (" +
          op.kind +
          "): " +
          (error.message || "Boolean failed. Check dimensions."),
      );
    } finally {
      body.delete();
      tool?.delete();
    }
    body = next;
  }
  return body;
}
function baseShape(f) {
  if (f.type === "Sketch") {
    const [first, ...rest] = solve(f),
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
    return Float32Array.from(
      triangles.flatMap((i) => vertices.slice(i * 3, i * 3 + 3)),
    );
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
