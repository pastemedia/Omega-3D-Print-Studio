import { rebuild, syncInstances } from "./design.mjs";
import { valid } from "./model.mjs";
import { orientation, center } from "./pose.mjs";

export function replaceShape(parts, index, solid) {
  const { group, uid, links, family, finish } = parts[index];
  parts[index] = Object.assign(solid, { group, uid, links, family, finish });
  syncInstances(parts, solid);
}

// Solver writes placements and link parameters. Reuse read-only mesh arrays.
export function stageFillet(project, index, solid) {
  const parts = project.parts.map((p) => ({
    ...p,
    links: structuredClone(p.links),
  }));
  const family = parts[index].family;
  const changed = parts.map(
    (p, i) => i === index || Boolean(family && p.family === family),
  );
  replaceShape(parts, index, { ...solid });
  rebuild(parts);
  // Stop at the project limit without constructing a huge repeated-family string.
  let size =
    JSON.stringify({ ...project, parts: [] }).length + parts.length - 1;
  for (const part of parts) {
    size += JSON.stringify(part).length;
    if (size > 96000000)
      throw Error("Fillet exceeds project size after updating linked parts.");
  }
  if (!valid({ ...project, parts }))
    throw Error("Fillet exceeds project limits after updating linked parts.");
  const moved = parts.map((p, i) => {
    const prior = project.parts[i];
    return (
      center(p).distanceTo(center(prior)) > 1e-6 ||
      orientation(p).angleTo(orientation(prior)) > 1e-6
    );
  });
  return { parts, changed, moved };
}
