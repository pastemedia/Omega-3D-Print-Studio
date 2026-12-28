// G17 XY only. Endpoints are resolved by the modal G-code interpreter.
// Check swept cardinal extrema analytically, independently of preview detail.
const turn = 2 * Math.PI;
const positive = (a) => (a < 0 ? a + turn : a);
export function xyArc(x, y, u, v, p, clockwise, absolute = false) {
  if (![x, y, u, v].every(Number.isFinite))
    throw Error("Arc requires known XY positions.");
  if (Object.keys(p).some((k) => !"XYZEFIJR".includes(k)))
    throw Error("Unsupported arc parameter.");
  const dx = u - x,
    dy = v - y,
    chord = Math.hypot(dx, dy),
    sign = clockwise ? -1 : 1;
  let cx, cy;
  if ("R" in p) {
    if (
      "I" in p ||
      "J" in p ||
      !chord ||
      !p.R ||
      chord > 2 * Math.abs(p.R) + 1e-9
    )
      throw Error("Invalid arc radius or ambiguous centre.");
    const shift =
      (sign *
        Math.sign(p.R) *
        Math.sqrt(Math.max(0, p.R * p.R - (chord * chord) / 4))) /
      chord;
    cx = (x + u) / 2 - dy * shift;
    cy = (y + v) / 2 + dx * shift;
  } else {
    if (absolute && (!("I" in p) || !("J" in p)))
      throw Error("Absolute arc centre requires I and J.");
    cx = absolute ? p.I : x + (p.I ?? 0);
    cy = absolute ? p.J : y + (p.J ?? 0);
  }
  const r = Math.hypot(x - cx, y - cy),
    endRadius = Math.hypot(u - cx, v - cy);
  if (!(r > 0 && r <= 1e6) || Math.abs(r - endRadius) > 0.005)
    throw Error("Inconsistent arc centre or radius.");
  const start = Math.atan2(y - cy, x - cx),
    end = Math.atan2(v - cy, u - cx);
  const sweep = chord === 0 ? turn : positive(sign * (end - start));
  if (!(sweep > 0)) throw Error("Degenerate arc.");
  let minX = Math.min(x, u),
    minY = Math.min(y, v),
    maxX = Math.max(x, u),
    maxY = Math.max(y, v);
  const radius = Math.max(r, endRadius);
  for (const [a, ix, iy] of [
    [0, 1, 0],
    [Math.PI / 2, 0, 1],
    [Math.PI, -1, 0],
    [-Math.PI / 2, 0, -1],
  ]) {
    if (positive(sign * (a - start)) > sweep + 1e-12) continue;
    minX = Math.min(minX, cx + radius * ix);
    maxX = Math.max(maxX, cx + radius * ix);
    minY = Math.min(minY, cy + radius * iy);
    maxY = Math.max(maxY, cy + radius * iy);
  }
  // Limit chord sag to 0.02 mm and angle to 10 degrees.
  const count = Math.ceil(
    sweep / Math.min(Math.PI / 18, 2 * Math.acos(Math.max(0, 1 - 0.02 / r))),
  );
  return {
    minX,
    minY,
    maxX,
    maxY,
    length: r * sweep,
    count,
    trace(draw) {
      let px = x,
        py = y;
      for (let i = 1; i <= count; i++) {
        const angle = start + (sign * sweep * i) / count;
        const tx = i === count ? u : cx + r * Math.cos(angle),
          ty = i === count ? v : cy + r * Math.sin(angle);
        draw(px, py, tx, ty);
        px = tx;
        py = ty;
      }
    },
  };
}
