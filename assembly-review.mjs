import * as T from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { fitPanel } from "./fit-panel.mjs";
import { fitCsv } from "./fit-check.mjs";

// Borrow display geometry only. Never modify project materials or poses.
export function reviewAssembly(parts, objects, download) {
  const $ = (id) => document.getElementById(id);
  const dialog = $("assemblyReview"),
    host = $("reviewScene"),
    panel = $("fitPanel"),
    save = $("fitCsv"),
    note = $("reviewNote");
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
  const camera = new T.PerspectiveCamera(38, 1, 0.01, 100000);
  camera.up.set(0, 0, 1);
  const orbit = new OrbitControls(camera, renderer.domElement);
  const scene = new T.Scene(),
    light = new T.DirectionalLight(0xfff4dd, 2.2);
  light.position.set(2, -3, 5);
  scene.add(light, new T.HemisphereLight(0xe6f6ff, 0x66768b, 1.6));
  const neutral = new T.MeshStandardMaterial({ color: 0x7994ab }),
    red = new T.MeshStandardMaterial({ color: 0xff514b }),
    yellow = new T.MeshStandardMaterial({ color: 0xffb645 }),
    ghost = new T.MeshBasicMaterial({
      color: 0xaacbe1,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    });
  const items = objects.map((obj) => {
    const item = new T.Mesh(obj.geometry, neutral);
    item.position.copy(obj.position);
    item.quaternion.copy(obj.quaternion);
    item.scale.copy(obj.scale);
    scene.add(item);
    return item;
  });
  const boxes = items.map((item) => new T.Box3().setFromObject(item, true));
  const draw = () => renderer.render(scene, camera);
  let region,
    focus = boxes;
  function frame() {
    const bounds = focus.reduce((b, x) => b.union(x), new T.Box3());
    const radius = Math.max(0.1, bounds.getSize(new T.Vector3()).length() / 2);
    bounds.getCenter(orbit.target);
    camera.position
      .set(0.72, -1, 0.76)
      .normalize()
      .multiplyScalar((3.4 * radius) / Math.min(1, camera.aspect))
      .add(orbit.target);
    camera.near = Math.max(0.0001, radius / 10000);
    camera.far = radius * 1000;
    camera.updateProjectionMatrix();
    orbit.update();
    draw();
  }
  function clearRegion() {
    if (region) {
      scene.remove(region);
      region.geometry.dispose();
      region = null;
    }
  }
  function highlight(rows) {
    clearRegion();
    items.forEach((item) => {
      item.visible = true;
      item.material = neutral;
    });
    for (const { a, b, after } of rows)
      for (const i of [a, b])
        if (items[i].material !== red)
          items[i].material = after.kind === "Overlap" ? red : yellow;
    note.textContent =
      "Red · overlap     Amber · contact or below minimum     Drag to orbit";
    focus = boxes;
    frame();
  }
  function isolate({ a, b, after }) {
    clearRegion();
    items.forEach((item, i) => {
      item.visible = i === a || i === b;
      item.material = ghost;
    });
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(after.region, 3));
    g.computeVertexNormals();
    region = new T.Mesh(g, red);
    scene.add(region);
    note.textContent =
      "Parts " +
      (a + 1) +
      " + " +
      (b + 1) +
      " · red shows " +
      Number(after.volume.toFixed(6)) +
      " mm³ of shared volume";
    focus = [boxes[a], boxes[b]];
    frame();
  }
  const fit = fitPanel(),
    home = panel.parentNode,
    next = panel.nextSibling,
    previous = $("fitLimit").value;
  const saveResult = (rows) => {
    save.disabled = !rows;
    save.onclick = rows
      ? () =>
          download(
            "fit.csv",
            fitCsv(parts.length, rows, $("fitLimit").valueAsNumber),
          )
      : null;
  };
  saveResult(null);
  const observer = new ResizeObserver(() => {
    if (!host.clientHeight) return;
    renderer.setSize(host.clientWidth, host.clientHeight);
    camera.aspect = host.clientWidth / host.clientHeight;
    frame();
  });
  dialog.onclose = () => {
    fit.reset();
    saveResult(null);
    observer.disconnect();
    orbit.dispose();
    clearRegion();
    for (const m of [neutral, red, yellow, ghost]) m.dispose();
    renderer.dispose();
    host.replaceChildren();
    home.insertBefore(panel, next);
    $("fitLimit").value = previous;
    $("reviewReset").onclick = dialog.onclose = null;
  };
  $("reviewClose").onclick = () => dialog.close();
  $("reviewReset").onclick = frame;
  orbit.addEventListener("change", draw);
  host.replaceChildren(renderer.domElement);
  dialog.append(panel);
  $("fitLimit").value = "0";
  panel.open = true;
  dialog.showModal();
  observer.observe(host);
  fit.compare(
    parts,
    { parts, changed: [], moved: [] },
    [boxes],
    highlight,
    isolate,
    saveResult,
  );
}
