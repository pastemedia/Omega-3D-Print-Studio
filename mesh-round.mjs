import {
  findCorners,
  planCorners,
  transitionTool,
  cornerTool,
  blendCorner,
} from "./mesh-corners.mjs";
import { findRims, cutRim } from "./mesh-rims.mjs";
import { Matrix4, Vector3, Triangle } from "three";

// Extract signed creases directly on a consistently wound triangle soup.
// Join collinear segments only when both adjacent face planes agree.
function creases(points) {
  const key = (v) =>
    v
      .toArray()
      .map((n) => Math.round(n * 1e5))
      .join(",");
  const pending = new Map(),
    groups = new Map();
  for (let i = 0; i < points.length; i += 9) {
    const f = [0, 3, 6].map((k) => new Vector3().fromArray(points, i + k));
    const n = new Triangle(...f).getNormal(new Vector3());
    for (let j = 0; j < 3; j++) {
      const a = f[j],
        b = f[(j + 1) % 3],
        u = key(a),
        v = key(b);
      const other = pending.get(v + "|" + u);
      if (!other) {
        pending.set(u + "|" + v, n);
        continue;
      }
      pending.delete(v + "|" + u);
      const z = b.clone().sub(a).normalize();
      const bend = n.clone().cross(other).dot(z);
      if (Math.abs(bend) < 1e-5) continue;
      const inside = bend < 0;
      const x = n.clone().add(other).normalize(),
        half = n.angleTo(other) / 2;
      if (inside) x.negate();
      if ([z.x, z.y, z.z].find((c) => Math.abs(c) > 1e-6) < 0) z.negate();
      const id = [
        inside,
        key(z),
        key(x),
        key(a.clone().cross(z)),
        Math.round(half * 1e5),
      ].join("|");
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push({
        a: a.dot(z) < b.dot(z) ? a : b,
        b: a.dot(z) < b.dot(z) ? b : a,
        z,
        x,
        half,
        inside,
        normals:
          !inside && Math.abs(half - Math.PI / 4) < 1e-5 ? [n, other] : null,
      });
    }
  }
  const edges = [];
  for (const group of groups.values()) {
    group.sort((p, q) => p.a.dot(p.z) - q.a.dot(q.z));
    let last;
    for (const e of group) {
      if (last && last.b.distanceTo(e.a) < 1e-5) last.b = e.b;
      else {
        edges.push(e);
        last = e;
      }
    }
  }
  if (!edges.length) throw Error("No sharp creases found. Try Edge fillet.");
  return edges;
}

const arcSteps = (half) => Math.max(6, Math.ceil(half * 24));

export function meshRoundSession(k, points) {
  const edges = creases(points);
  const rims = findRims(edges);
  const corners = findCorners(edges);
  return ({ chosen, radius, radii = {}, transition = false }) => {
    if (!chosen)
      return {
        corners: corners.map((c) => c.ids),
        rims: rims.map(({ members, radius, direction, center }) => ({
          center: center.toArray(),
          members,
          radius,
          bore: direction < 0,
        })),
        inside: edges.map((e) => e.inside),
        lines: edges.map((e) => [e.a.toArray(), e.b.toArray()]),
      };
    const owned = [];
    const own = (m) => {
      owned.push(m);
      return m;
    };
    try {
      const raw = new k.Mesh({
        numProp: 3,
        vertProperties: points,
        triVerts: Uint32Array.from({ length: points.length / 3 }, (_, i) => i),
      });
      let body = own(new k.Manifold(raw.merge()));
      if (!chosen.length || new Set(chosen).size !== chosen.length)
        throw Error("Select distinct edges.");
      if (!(body.volume() > 0))
        throw Error("Use a closed, outward-facing mesh.");
      const { plan, profiles } = planCorners(
        edges,
        corners,
        chosen,
        radius,
        radii,
        transition,
      );
      for (const i of chosen) {
        const [r, s] = radii[i] ?? [radius, radius];
        if (![r, s].every((v) => Number.isFinite(v) && v > 0))
          throw Error("Use positive radii.");
        if (i >= edges.length) {
          const rim = rims[i - edges.length];
          if (r !== s)
            throw Error("Use a constant radius around a circular edge.");
          if (rim.members.some((id) => chosen.includes(id)))
            throw Error("Select the rim or its segments separately.");
          const previous = body;
          body = own(cutRim(k, body, rim, r));
          owned.splice(owned.indexOf(previous), 1);
          previous.delete();
          continue;
        }
        const { a, b, x, z, half, inside } = edges[i];
        // The centre of the tangent arc lies r / cos(half) inside the edge.
        const span = Math.sin(half),
          offset = 1 / Math.cos(half),
          steps = arcSteps(half);
        const profile = [];
        for (let j = 0; j <= steps; j++) {
          const t = half * (1 - (2 * j) / steps);
          profile.push([r * (Math.cos(t) - offset), r * Math.sin(t)]);
        }
        profile.push([r * 0.25, -r * span], [r * 0.25, r * span]);
        const matrix = new Matrix4()
          .makeBasis(x, z.clone().cross(x), z)
          .setPosition(a);
        const cutter = own(
          profiles.has(i)
            ? transitionTool(k, profile, r, profiles.get(i))
            : k.Manifold.extrude([profile], a.distanceTo(b), 0, 0, [
                s / r,
                s / r,
              ]),
        );
        const tool = own(cutter.transform(matrix.elements));
        const previous = body;
        const before = body.volume();
        body = own(inside ? body.add(tool) : body.subtract(tool));
        const change = (body.volume() - before) * (inside ? 1 : -1);
        // Materialize the Boolean before releasing its operands.
        for (const operand of [previous, cutter, tool]) {
          owned.splice(owned.indexOf(operand), 1);
          operand.delete();
        }
        if (!(change > 1e-7))
          throw Error("Edge " + (i + 1) + " produced no usable rounding.");
        if (inside) {
          // Tangent triangle minus the polygonal sector, integrated along a linear taper.
          const area =
            Math.tan(half) - (steps * Math.sin((2 * half) / steps)) / 2;
          const expected =
            (area * a.distanceTo(b) * (r * r + r * s + s * s)) / 3;
          if (Math.abs(change - expected) > Math.max(1e-6, expected * 0.005))
            throw Error(
              "Inside edge " +
                (i + 1) +
                " lacks clearance. Reduce the radius or select fewer edges.",
            );
        }
      }
      if (plan.length) {
        const tool = own(cornerTool(k, arcSteps(Math.PI / 4)));
        for (const corner of plan) {
          const previous = body;
          body = own(blendCorner(body, tool, corner));
          owned.splice(owned.indexOf(previous), 1);
          previous.delete();
        }
      }
      if (body.isEmpty() || !(body.volume() > 0) || body.numTri() > 100000)
        throw Error("No usable rounding. Check edge selection and radius.");
      const data = body.getMesh(),
        out = new Float32Array(data.triVerts.length * 3);
      data.triVerts.forEach((id, i) =>
        out.set(data.vertProperties.subarray(id * 3, id * 3 + 3), i * 3),
      );
      return { points: out };
    } finally {
      for (const m of owned.reverse()) m.delete();
    }
  };
}
