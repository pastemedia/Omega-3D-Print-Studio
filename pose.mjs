import { Euler, Quaternion, Vector3 } from "three";
const rad = Math.PI / 180;
export const orientation = (p) =>
  new Quaternion().setFromEuler(
    new Euler((p.roll ?? 0) * rad, (p.pitch ?? 0) * rad, p.angle * rad, "ZYX"),
  );
export const center = (p) => new Vector3(p.x, p.y, p.z + p.h / 2);
const clean = (n) => Math.round(n * 1e10) / 1e10;
function setRotation(p, q) {
  const e = new Euler().setFromQuaternion(q, "ZYX");
  p.roll = clean(e.x / rad);
  p.pitch = clean(e.y / rad);
  p.angle = clean(e.z / rad);
}
function setCenter(p, v) {
  p.x = clean(v.x);
  p.y = clean(v.y);
  p.z = clean(v.z - p.h / 2);
}
export function rotateParts(parts, base, field, value) {
  const delta = orientation({ ...base, [field]: value }).multiply(
    orientation(base).invert(),
  );
  const pivot = center(base);
  for (const p of parts)
    if (p === base || (base.group && base.group === p.group)) {
      setCenter(p, center(p).sub(pivot).applyQuaternion(delta).add(pivot));
      setRotation(p, delta.clone().multiply(orientation(p)));
    }
}
export function relative(a, b) {
  const r = {};
  setRotation(r, orientation(b).invert().multiply(orientation(a)));
  return {
    roll: r.roll,
    pitch: r.pitch,
    turn: r.angle,
    offset: center(a)
      .sub(center(b))
      .applyQuaternion(orientation(b).invert())
      .toArray(),
  };
}
// Solve a mate in reference coordinates. Traversal may start on either side.
export function solvePose(a, b, l, forward) {
  const moving = forward ? a : b,
    fixed = forward ? b : a;
  const q = orientation({ ...l, angle: l.turn ?? 0 });
  setRotation(moving, orientation(fixed).multiply(forward ? q : q.invert()));
  const frame = orientation(b).multiply(orientation({ angle: -l.angle }));
  const extent = (p, axis) => {
    const v = axis
      .clone()
      .applyQuaternion(frame)
      .applyQuaternion(orientation(p).invert());
    return (
      (Math.abs(v.x) * p.w + Math.abs(v.y) * p.d + Math.abs(v.z) * p.h) / 2
    );
  };
  const dirs = {
    Stack: [0, 0, 1],
    Below: [0, 0, -1],
    Side: [1, 0, 0],
    Left: [-1, 0, 0],
    Front: [0, -1, 0],
    Back: [0, 1, 0],
  };
  const d = new Vector3();
  if (l.mode === "Keep" && l.offset)
    d.fromArray(l.offset).applyQuaternion(orientation(b));
  else {
    if (dirs[l.mode]) {
      d.fromArray(dirs[l.mode]);
      d.multiplyScalar(extent(a, d) + extent(b, d) + l.gap);
      if (dirs[l.mode][2] === 0) {
        const up = new Vector3(0, 0, 1);
        d.z = extent(a, up) - extent(b, up);
      }
    } else if (l.mode === "Keep") d.set(l.dx, l.dy, l.dz + (a.h - b.h) / 2);
    else if (l.mode === "Concentric") d.z = l.dz + (a.h - b.h) / 2;
    d.applyQuaternion(frame);
  }
  setCenter(moving, center(fixed).addScaledVector(d, forward ? 1 : -1));
}

// Store the point in unit-box coordinates and the normal as a covector.
// Inverse-transpose scaling keeps the tangent plane correct after resizing.
export function surfaceAnchor(part, localPoint, localNormal) {
  const size = new Vector3(part.w, part.d, part.h);
  return {
    p: localPoint.clone().divide(size).toArray(),
    n: localNormal.clone().multiply(size).normalize().toArray(),
  };
}
export function validAnchor(v) {
  return (
    [v?.p, v?.n].every(
      (a) =>
        Array.isArray(a) &&
        a.length === 3 &&
        a.every((x) => Number.isFinite(x) && Math.abs(x) <= 1.001),
    ) && Math.abs(Math.hypot(...v.n) - 1) < 1e-5
  );
}
function anchorVectors(part, anchor) {
  const size = new Vector3(part.w, part.d, part.h);
  return {
    p: new Vector3(...anchor.p).multiply(size),
    n: new Vector3(...anchor.n).divide(size).normalize(),
  };
}
export function solveSurface(a, b, l, forward) {
  const A = anchorVectors(a, l.pickA),
    B = anchorVectors(b, l.pickB);
  const alignment = new Quaternion().setFromUnitVectors(
    A.n,
    B.n.clone().negate(),
  );
  const relativeQ = new Quaternion()
    .setFromAxisAngle(B.n, l.turn * rad)
    .multiply(alignment);
  if (forward) setRotation(a, orientation(b).multiply(relativeQ));
  else setRotation(b, orientation(a).multiply(relativeQ.invert()));
  const delta = B.p
    .addScaledVector(B.n, l.gap)
    .applyQuaternion(orientation(b))
    .sub(A.p.applyQuaternion(orientation(a)));
  if (forward) setCenter(a, center(b).add(delta));
  else setCenter(b, center(a).sub(delta));
}
