import { fitPanel } from "./fit-panel.mjs";
import * as T from "three";
import { stageFillet } from "./fillet-assembly.mjs";
import { center, orientation } from "./pose.mjs";
import { mesh, beds } from "./model.mjs";
import { measures } from "./stl.mjs";

// Borrow the source geometry. Only the result belongs to this dialog.
export function filletPreview(
  source,
  lines,
  display,
  camera,
  project,
  index,
  objects,
  metrics,
) {
  const fit = fitPanel();
  const clash = new T.MeshStandardMaterial({
    color: 0xff5555,
    roughness: 0.55,
  });
  const scene = new T.Scene();
  const light = new T.DirectionalLight(0xfff5e2, 2.5);
  light.position.set(2, -3, 5);
  const rim = new T.DirectionalLight(0x99dfff, 1.6);
  rim.position.set(-2, 4, 1);
  scene.add(new T.HemisphereLight(0xe4f2ff, 0x606c83, 1.45), light, rim);
  const original = new T.Mesh(
    source,
    new T.MeshStandardMaterial({ color: 0x58ccb6, roughness: 0.45 }),
  );
  scene.add(original);
  const bar = document.getElementById("filletViews");
  const modes = bar.querySelectorAll("[data-view]");
  const stats = document.getElementById("filletStats");
  const scope = document.getElementById("filletProject");
  const linked = new T.MeshStandardMaterial({
    color: 0xa69cff,
    roughness: 0.55,
  });
  const unchanged = new T.MeshStandardMaterial({
    color: 0x8394a7,
    roughness: 0.65,
  });
  const moved = new T.MeshStandardMaterial({ color: 0xffae52, roughness: 0.5 });
  const ghost = new T.MeshBasicMaterial({
    color: 0xb7d6eb,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
  });
  let isolation;
  const regions = [];
  function removeRegions() {
    for (const item of regions) {
      item.removeFromParent();
      item.geometry.dispose();
    }
    regions.length = 0;
    isolation = undefined;
  }
  let assembly,
    wide = false,
    partStats = "",
    projectStats = "";
  function buildAssembly(stage, volume, fmt) {
    const group = new T.Group();
    const bounds = new T.Box3();
    const stages = [project.parts, stage.parts].map((parts, after) => {
      const layer = new T.Group();
      parts.forEach((p, i) => {
        const geometry =
          after && stage.changed[i] ? result.geometry : objects[i].geometry;
        const material =
          i === index
            ? original.material
            : stage.changed[i]
              ? linked
              : stage.moved[i]
                ? moved
                : unchanged;
        const item = new T.Mesh(geometry, material);
        item.position.copy(center(p));
        item.quaternion.copy(orientation(p));
        layer.add(item);
      });
      layer.updateMatrixWorld(true);
      bounds.expandByObject(layer);
      group.add(layer);
      return layer;
    });
    const boxes = stages.map((layer) =>
      layer.children.map((item) => new T.Box3().setFromObject(item, true)),
    );
    const [w, d, h] = beds[project.bed];
    const outside = boxes[1].some(
      ({ min, max }) =>
        min.x < -w / 2 - 0.001 ||
        max.x > w / 2 + 0.001 ||
        min.y < -d / 2 - 0.001 ||
        max.y > d / 2 + 0.001 ||
        min.z < -0.001 ||
        max.z > h + 0.001,
    );
    const status = outside
      ? "Outside build volume"
      : boxes[1].some((b) => b.min.z > 0.001)
        ? "Floating part"
        : "Within build volume";
    const materials = stages.map((layer) =>
      layer.children.map((item) => item.material),
    );
    fit.compare(
      project.parts,
      stage,
      boxes,
      (rows) => {
        removeRegions();
        stages.forEach((layer, j) => {
          const overlap = new Set(
            rows
              .filter((row) => row[j ? "after" : "before"]?.kind === "Overlap")
              .flatMap((row) => [row.a, row.b]),
          );
          layer.children.forEach((item, i) => {
            item.visible = true;
            item.material = overlap.has(i) ? clash : materials[j][i];
          });
        });
        if (assembly) show(mode);
      },
      (pair) => {
        isolation = {};
        for (const [view, hit] of [
          ["original", pair.before],
          ["result", pair.after],
        ]) {
          isolation[view] =
            (view === "original" ? "Original" : "Result") +
            " · Parts " +
            (pair.a + 1) +
            " + " +
            (pair.b + 1) +
            " · " +
            (hit?.region
              ? hit.volume.toLocaleString("en-US", {
                  maximumFractionDigits: 6,
                }) + " mm³ intersection"
              : "No overlap") +
            "\nRed shows shared volume · Translucent parts show placement";
        }
        stages.forEach((layer, j) => {
          layer.children.forEach((item, i) => {
            item.visible = i === pair.a || i === pair.b;
            item.material = ghost;
          });
          const positions = (j ? pair.after : pair.before)?.region;
          if (!positions) return;
          const geometry = new T.BufferGeometry();
          geometry.setAttribute(
            "position",
            new T.BufferAttribute(positions, 3),
          );
          geometry.computeVertexNormals();
          const item = new T.Mesh(geometry, clash);
          layer.add(item);
          regions.push(item);
        });
        wide = true;
        show(pair.after?.region ? "result" : "original");
      },
    );
    // Use one frame for both states so translations stay visible.
    const extent = bounds.getSize(new T.Vector3()).length();
    if (!source.boundingBox) source.computeBoundingBox();
    const scale =
      (0.82 * source.boundingBox.getSize(new T.Vector3()).length()) /
      Math.max(0.001, extent);
    group.scale.setScalar(scale);
    group.position
      .copy(bounds.getCenter(new T.Vector3()))
      .multiplyScalar(-scale);
    const delta = stage.changed.reduce(
      (sum, changed, i) =>
        changed ? sum + volume - metrics(objects[i].geometry).volume : sum,
      0,
    );
    const copies = stage.changed.filter(Boolean).length;
    const count = stage.moved.filter(Boolean).length;
    projectStats =
      "Result · " +
      stage.parts.length +
      " parts · " +
      copies +
      " updated · " +
      count +
      " repositioned · " +
      status +
      "\nSummed Δ " +
      (delta > 0 ? "+" : "") +
      fmt(delta) +
      " mm³ · Teal selected · Violet linked · Amber moved";
    scene.add(group);
    return group;
  }
  let mode = "edges",
    result,
    solid,
    baseline;
  const render = () => display.render(mode === "edges" ? lines : scene, camera);
  function show(next) {
    if (next === "result" && !result) return;
    mode = next;
    const inProject = wide && mode !== "edges";
    original.visible = !inProject && mode === "original";
    if (result) result.visible = !inProject && mode === "result";
    if (assembly) {
      assembly.visible = inProject;
      assembly.children[0].visible = mode === "original";
      assembly.children[1].visible = mode === "result";
    }
    scope.hidden = !assembly;
    scope.setAttribute("aria-pressed", String(inProject));
    stats.textContent = inProject
      ? (isolation?.[mode] ?? projectStats)
      : partStats;
    for (const b of modes) {
      b.disabled = b.dataset.view === "result" && !result;
      b.setAttribute("aria-pressed", String(b.dataset.view === mode));
    }
    stats.hidden = !result;
    render();
  }
  function reset() {
    fit.reset();
    removeRegions();
    wide = false;
    if (assembly) {
      scene.remove(assembly);
      assembly.clear();
      assembly = undefined;
    }
    partStats = projectStats = "";
    if (result) {
      scene.remove(result);
      result.geometry.dispose();
      result.material.dispose();
      result = solid = undefined;
      stats.textContent = "";
    }
    show("edges");
  }
  for (const b of modes) b.onclick = () => show(b.dataset.view);
  scope.onclick = () => {
    wide = mode === "edges" || !wide;
    show(mode === "edges" ? "result" : mode);
  };
  reset();
  return {
    render,
    reset,
    get picking() {
      return mode === "edges";
    },
    get solid() {
      return solid;
    },
    inspect(candidate) {
      const stage = stageFillet(project, index, candidate);
      baseline ??= metrics(source);
      result = mesh(candidate);
      result.position.set(0, 0, 0);
      result.quaternion.identity();
      result.material.dispose();
      result.material = original.material.clone();
      scene.add(result);
      const { volume, triangles } = measures(result.geometry);
      const delta = volume - baseline.volume;
      const fmt = (v) =>
        v.toLocaleString("en-US", { maximumFractionDigits: 3 });
      partStats =
        "Volume " +
        fmt(baseline.volume) +
        " → " +
        fmt(volume) +
        " mm³  ·  Δ " +
        (delta > 0 ? "+" : "") +
        fmt(delta) +
        " mm³  ·  " +
        fmt(triangles) +
        " triangles";
      if (stage.parts.length > 1) {
        assembly = buildAssembly(stage, volume, fmt);
        wide =
          stage.changed.filter(Boolean).length > 1 || stage.moved.some(Boolean);
      }
      solid = candidate;
      show("result");
    },
    dispose() {
      reset();
      scope.onclick = null;
      for (const material of [linked, unchanged, moved, clash, ghost])
        material.dispose();
      original.material.dispose();
      scene.clear();
      for (const b of modes) b.onclick = null;
    },
  };
}
