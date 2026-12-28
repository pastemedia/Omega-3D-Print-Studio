import * as T from "three";
import { mesh } from "./model.mjs";
import { measures } from "./stl.mjs";

// Borrow the source geometry. Only the result belongs to this dialog.
export function filletPreview(source, lines, display, camera) {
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
  const modes = bar.querySelectorAll("button");
  const stats = document.getElementById("filletStats");
  let mode = "edges",
    result,
    solid,
    baseline;
  const render = () => display.render(mode === "edges" ? lines : scene, camera);
  function show(next) {
    if (next === "result" && !result) return;
    mode = next;
    original.visible = mode === "original";
    if (result) result.visible = mode === "result";
    for (const b of modes) {
      b.disabled = b.dataset.view === "result" && !result;
      b.setAttribute("aria-pressed", String(b.dataset.view === mode));
    }
    stats.hidden = !result;
    render();
  }
  function reset() {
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
      baseline ??= measures(source);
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
      stats.textContent =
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
      solid = candidate;
      show("result");
    },
    dispose() {
      reset();
      original.material.dispose();
      scene.clear();
      for (const b of modes) b.onclick = null;
    },
  };
}
