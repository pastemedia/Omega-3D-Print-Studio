import { Matrix4, Vector3 } from "three";

// Find connected right-angle boundaries sharing a planar cap. Validate every
// vertex against a regular polygon before using the polygon as a sweep path.
export function findRims(edges) {
  const key = (p) =>
    p
      .toArray()
      .map((x) => Math.round(x * 1e5))
      .join(",");
  const planes = new Map();
  edges.forEach((e, id) => {
    if (!e.normals) return;
    for (const axis of e.normals) {
      const name = key(axis) + "|" + Math.round(axis.dot(e.a) * 1e5);
      if (!planes.has(name)) planes.set(name, { axis, ids: [] });
      planes.get(name).ids.push(id);
    }
  });
  const rims = [];
  for (const { axis, ids } of planes.values()) {
    if (ids.length < 12) continue;
    const links = new Map();
    for (const i of ids)
      for (const p of [edges[i].a, edges[i].b]) {
        const k = key(p);
        if (!links.has(k)) links.set(k, []);
        links.get(k).push(i);
      }
    const used = new Set();
    for (const first of ids) {
      if (used.has(first)) continue;
      let i = first,
        p = edges[i].a;
      const points = [],
        members = [];
      while (!used.has(i)) {
        used.add(i);
        members.push(i);
        points.push(p);
        const { a, b } = edges[i];
        p = key(p) === key(a) ? b : a;
        const next = links.get(key(p));
        if (next.length !== 2) break;
        i = next[0] === i ? next[1] : next[0];
      }
      const n = members.length;
      if (n < 12 || i !== first || key(p) !== key(points[0])) continue;
      const center = points
        .reduce((sum, v) => sum.add(v), new Vector3())
        .divideScalar(n);
      const radial = points[0].clone().sub(center);
      const radius = radial.length();
      const direction = Math.sign(radial.dot(edges[first].x));
      const step =
        ((2 * Math.PI) / n) *
        Math.sign(
          radial.clone().cross(points[1].clone().sub(center)).dot(axis),
        );
      if (radius < 0.001 || !step || !direction) continue;
      if (
        !points.every(
          (v, j) =>
            radial
              .clone()
              .applyAxisAngle(axis, j * step)
              .add(center)
              .distanceTo(v) < Math.max(1e-5, radius * 1e-5) &&
            direction * edges[members[j]].x.dot(v.clone().sub(center)) > 0,
        )
      )
        continue;
      rims.push({
        members,
        center,
        axis,
        radial: radial.normalize(),
        radius,
        direction,
      });
    }
  }
  return rims;
}

export function cutRim(k, body, rim, r, opposite = r) {
  const { members, center, axis, radial, radius: R, direction: d } = rim;
  if (Math.max(r, opposite) >= R)
    throw Error("Choose a fillet radius smaller than the rim radius.");
  const n = members.length;
  const profile = [];
  // The profile runs from the cylindrical side to the flat cap.
  for (let j = 0; j <= 24; j++) {
    const t = (j * Math.PI) / 48;
    profile.push([R + d * r * (Math.cos(t) - 1), r * (Math.sin(t) - 1)]);
  }
  const gap = r * 0.1;
  profile.push([R - d * r, gap], [R + d * gap, gap], [R + d * gap, -r]);
  if (d > 0) profile.reverse();
  const frame = new Matrix4()
    .makeBasis(radial, axis.clone().cross(radial), axis)
    .setPosition(center);
  const sweep = k.Manifold.revolve([profile], k.forDivisions(n, 360));
  let variable, tool, result;
  const mean = (r + opposite) / 2,
    amplitude = (r - opposite) / 2;
  try {
    // Smooth periodic interpolation, with zero slope at both diameter ends.
    if (r !== opposite)
      variable = sweep.warp((p) => {
        const length = Math.hypot(p[0], p[1]);
        const scale = (mean + (amplitude * p[0]) / length) / r;
        const radialScale = (R + (length - R) * scale) / length;
        p[0] *= radialScale;
        p[1] *= radialScale;
        p[2] *= scale;
      });
    tool = (variable ?? sweep).transform(frame.elements);
    result = body.subtract(tool);
    // Integrate the annular area removed by the quarter-circle at each height.
    // Angular averages of radius squared and cubed for the cosine profile.
    const second = mean ** 2 + amplitude ** 2 / 2;
    const third = mean ** 3 + 1.5 * mean * amplitude ** 2;
    const expected =
      n *
      Math.sin((2 * Math.PI) / n) *
      (R * second * (1 - Math.PI / 4) -
        (d * third * (5 / 3 - Math.PI / 2)) / 2);
    const removed = body.volume() - result.volume();
    if (!(removed > 0) || Math.abs(removed - expected) > expected * 0.01)
      throw Error(
        "Rim clearance check failed. Reduce the radius or check overlapping cuts.",
      );
    return result;
  } catch (error) {
    result?.delete();
    throw error;
  } finally {
    tool?.delete();
    variable?.delete();
    sweep.delete();
  }
}
