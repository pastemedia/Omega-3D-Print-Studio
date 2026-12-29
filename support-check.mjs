// Synthetic jobs for software checks only. Never send to a printer.
import { part } from "./model.mjs";
import { sliceNative, sliceResin } from "./production.mjs";
import { readFile } from "node:fs/promises";
import { Shape, ExtrudeGeometry, Vector2 } from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import assert from "node:assert/strict";
const exe = process.argv[2];
assert(exe, "Supply the PrusaSlicer console path");
const shape = new Shape(
  [
    [0, 0],
    [8, 0],
    [8, 10],
    [26, 10],
    [26, 13],
    [0, 13],
  ].map(([x, y]) => new Vector2(x, y)),
);
const solid = new ExtrudeGeometry(shape, {
  depth: 10,
  bevelEnabled: false,
}).rotateX(Math.PI / 2);
solid.deleteAttribute("normal");
solid.deleteAttribute("uv");
const g = mergeVertices(solid);
const shelf = {
  ...part("Solid"),
  w: 26,
  d: 10,
  h: 13,
  color: "#112233",
  vertices: Array.from(g.attributes.position.array),
  faces: Array.from(g.index.array),
};
const ini = await readFile(new URL("fixture.ini", import.meta.url), "utf8");
for (const tool of [0, 2])
  for (const style of ["grid", "snug", "organic"]) {
    const job = {
      project: { version: 1, bed: "Prusa XL 2T", parts: [shelf] },
      slots: { "#112233": 1 },
      width: 45,
      rates: [1200, 1200],
      settings: {
        support_material: "1",
        support_material_style: style,
        support_material_auto: "1",
        support_material_buildplate_only: "1",
        support_material_threshold: 45,
        support_material_interface_layers: 2,
        support_material_extruder: tool,
        support_material_interface_extruder: tool,
      },
    };
    if (tool)
      await assert.rejects(
        sliceNative(exe, ini, job),
        /soluble-support profile/,
      );
    const profile = tool
      ? ini +
        "\nsupport_material_contact_distance = 0\nsupport_material_synchronize_layers = 1\n"
      : ini;
    const { bytes, report } = await sliceNative(exe, profile, job);
    if (tool)
      assert.ok(
        report.tower &&
          report.changes > 0 &&
          report.purge > 0 &&
          report.grams[1] > 0,
      );
    const text = bytes.toString();
    assert.ok(text.includes("; support_material_style = " + style));
    const paths = text
      .split(/^;TYPE:/m)
      .filter(
        (section) =>
          /^Support material/.test(section) && /^G1 .* E[0-9.]+/m.test(section),
      );
    assert.ok(paths.length > 0, "Missing support extrusion for " + style);
    console.log(
      style,
      "tool",
      tool,
      report.changes,
      "changes",
      paths.length,
      "support sections",
    );
  }
for (const bed of ["Prusa SL1", "Prusa SL1S SPEED"]) {
  const { report } = await sliceResin(exe, {
    project: {
      version: 1,
      bed,
      parts: [{ ...part("Box"), w: 12, d: 8, h: 1 }],
    },
    settings: {
      normal: 2.5,
      bottom: 30,
      step: 0.05,
      fade: 5,
      trees: true,
      supportDensity: 125,
    },
  });
  assert.equal(report.layers, 160);
  console.log(bed, report.layers, "layers at 125% support density");
}
