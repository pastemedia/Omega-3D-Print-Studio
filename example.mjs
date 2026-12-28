// Generate a local, editable showcase without checking a large mesh into git.
import { mkdir, writeFile } from "node:fs/promises";
import init from "replicad-opencascadejs";
import { setOC } from "replicad";
import M from "manifold-3d";
import { defaults, mate } from "./design.mjs";
import { tessellate } from "./cad.mjs";
import { fromTriangles } from "./stl.mjs";
import { prepare } from "./slice.mjs";
setOC(await init());
const kernel = await M();
kernel.setup();
const parts = ["Loft", "Fillet", "Sketch", "Sweep"].map((name, i) => {
  const feature = defaults(name);
  if (i === 2) feature.round = 3;
  if (i === 1) {
    const boss = {
      kind: "Boss",
      x: 15,
      y: 22,
      depth: 5,
      diameter: 18,
      enabled: true,
    };
    feature.operations = [
      boss,
      { ...boss, kind: "Hole", diameter: 9 },
      { ...boss, kind: "Pocket", x: 43, depth: 10, diameter: 14 },
    ];
  }
  const body = fromTriangles(kernel, tessellate(feature));
  return {
    ...body,
    feature,
    x: i % 2 ? 55 : -55,
    y: i < 2 ? 42 : -44,
    color: ["#41d4bc", "#e9b765", "#8caefc", "#e58874"][i],
  };
});
mate(parts, 2, 3, "Keep", 0);
const project = { version: 1, bed: "Prusa MK4S", parts };
prepare(project, 0.2);
await mkdir("dist", { recursive: true });
await writeFile("dist/CAD-workshop.omega3d", JSON.stringify(project));
