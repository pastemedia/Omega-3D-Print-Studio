import { Box3 } from "three";
import { mesh } from "./model.mjs";
import { compareFits, fitRequest } from "./fit-check.mjs";

export function partBounds(parts) {
  return parts.map((p) => {
    const obj = mesh(p);
    try {
      return new Box3().setFromObject(obj, true);
    } finally {
      obj.geometry.dispose();
      obj.material.dispose();
    }
  });
}

// Only pairs whose final bounds intersect can introduce interference.
// Reuse the fit review tolerances and compare per pair, never total volume.
export function guardOverlaps(kernel, before, after) {
  if (before.length !== after.length || after.length > 50)
    throw Error("Expected the same parts in both positions.");
  const boxes = partBounds(after);
  const fit = fitRequest(
    before,
    { parts: after, changed: after.map(() => true), moved: [] },
    [boxes],
    0,
  );
  return compareFits(kernel, fit).filter(
    (r) => r.change === "New overlap" || r.change === "Increased overlap",
  );
}
