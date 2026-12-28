import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { summarize, wallCsv } from "./preflight.mjs";
const $ = (id: string) => document.getElementById(id) as any;
export function inspectionPanel(selected, download) {
  const dialog = $("inspection"),
    stage = $("checkStage"),
    status = $("checkStatus"),
    save = $("probeExport");
  let renderer, orbit, task, timer, report, body, points;
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(38, 1, 0.01, 10000);
  camera.up.set(0, 0, 1);
  const sun = new T.DirectionalLight(0xffffff, 2.2);
  sun.position.set(4, -5, 7);
  scene.add(sun, new T.HemisphereLight(0xffffff, 0xaaaacc, 1.5));
  const render = () => {
    if (dialog.open && renderer) renderer.render(scene, camera);
  };
  function resize() {
    if (!dialog.open || !renderer || !stage.clientHeight) return;
    camera.aspect = stage.clientWidth / stage.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(stage.clientWidth, stage.clientHeight, false);
    render();
  }
  function fit() {
    if (!body) return;
    const { center, radius } = body.geometry.boundingSphere;
    orbit.target.copy(center);
    camera.position
      .set(1, -1.6, 1)
      .normalize()
      .multiplyScalar((3.4 * radius) / Math.min(1, camera.aspect))
      .add(center);
    camera.near = radius / 1000;
    camera.far = radius * 100;
    camera.updateProjectionMatrix();
    orbit.maxDistance = radius * 50;
    orbit.update();
    render();
  }
  function stop() {
    clearTimeout(timer);
    task?.terminate();
    task = null;
  }
  function dispose(obj) {
    if (!obj) return;
    scene.remove(obj);
    obj.geometry.dispose();
    obj.material.dispose();
  }
  const cut = new T.Plane(new T.Vector3(0, 0, -1), 0);
  function clip() {
    if (!body) return;
    const { min, max } = body.geometry.boundingBox;
    const t = $("checkCut").valueAsNumber / 100;
    const z = min.z + (max.z - min.z) * t;
    cut.constant = t === 1 ? max.z + 1 : z;
    $("cutValue").textContent = t === 1 ? "Full body" : z.toFixed(2) + " mm";
    render();
  }
  $("checkCut").oninput = clip;
  function update() {
    if (!report) return;
    try {
      const wall = $("wallLimit").valueAsNumber,
        angle = $("slopeLimit").valueAsNumber;
      const { min, thin, overhang, unmeasured, flags } = summarize(
        report,
        wall,
        angle,
      );
      const colors = body.geometry.getAttribute("color");
      const palette = [0x64b7ae, 0xff526a, 0xffb23c, 0xe253e4].map(
        (c) => new T.Color(c),
      );
      const grey = new T.Color(0x697489);
      flags.forEach((f, i) => {
        const color = !f && report.thickness[i] < 0 ? grey : palette[f];
        for (let j = 0; j < 3; j++)
          colors.setXYZ(i * 3 + j, color.r, color.g, color.b);
      });
      colors.needsUpdate = true;
      dispose(points);
      const hits = report.samples
        .filter((row) => row[4] < wall - 1e-5)
        .flatMap((row) => row.slice(1, 4));
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(hits, 3));
      points = new T.Points(
        g,
        new T.PointsMaterial({
          size: 4,
          color: 0xffccdc,
          clippingPlanes: [cut],
          depthTest: false,
          transparent: true,
        }),
      );
      points.renderOrder = 2;
      points.visible = $("probeDots").checked;
      scene.add(points);
      $("wallStats").textContent = Number.isFinite(min)
        ? min.toFixed(3) + " mm"
        : "No valid samples";
      $("riskStats").textContent =
        thin + " thin samples · " + overhang.toFixed(1) + " mm² overhang";
      $("shellStats").textContent =
        report.cavities +
        (report.cavities === 1 ? " sealed cavity · " : " sealed cavities · ") +
        report.floating +
        (report.floating === 1 ? " floating shell" : " floating shells");
      status.textContent =
        report.samples.length +
        " / " +
        report.attempts +
        " valid rays · " +
        unmeasured +
        " / " +
        flags.length +
        " triangles without a measurement";
      render();
    } catch (e) {
      $("riskStats").textContent = "Previous limits shown";
      status.textContent = e.message;
    }
  }
  $("wallLimit").oninput =
    $("slopeLimit").oninput =
    $("probeDots").onchange =
      update;
  $("checkFit").onclick = fit;
  save.onclick = () => {
    if (report) download("walls.csv", wallCsv(report));
  };
  $("checkClose").onclick = () => dialog.close();
  dialog.onclose = () => {
    stop();
    dispose(body);
    dispose(points);
    report = body = points = null;
    renderer?.renderLists.dispose();
  };
  $("inspectPrint").onclick = () => {
    const o = selected();
    if (!o) return;
    dialog.showModal();
    status.textContent = "Tracing surface normals…";
    save.disabled = true;
    for (const id of ["wallStats", "riskStats", "shellStats"])
      $(id).textContent = "—";
    if (!renderer) {
      renderer = new T.WebGLRenderer({ antialias: true });
      renderer.localClippingEnabled = true;
      renderer.setClearColor(0x101824);
      stage.append(renderer.domElement);
      orbit = new OrbitControls(camera, renderer.domElement);
      orbit.addEventListener("change", render);
      new ResizeObserver(resize).observe(stage);
    }
    resize();
    task = new Worker("hollow.js", { type: "module" });
    function fail(message) {
      stop();
      status.textContent = message;
    }
    task.onerror = () => fail("Inspection worker unavailable.");
    timer = setTimeout(
      () => fail("Inspection timed out. Try a simpler mesh."),
      60000,
    );
    task.onmessage = ({ data }) => {
      if (data.error) return fail(data.error);
      stop();
      report = data.report;
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.BufferAttribute(report.positions, 3));
      g.setAttribute(
        "color",
        new T.BufferAttribute(new Float32Array(report.positions.length), 3),
      );
      g.computeVertexNormals();
      g.computeBoundingBox();
      g.computeBoundingSphere();
      body = new T.Mesh(
        g,
        new T.MeshStandardMaterial({
          vertexColors: true,
          clippingPlanes: [cut],
          side: T.DoubleSide,
          roughness: 0.8,
        }),
      );
      scene.add(body);
      $("checkCut").value = 100;
      clip();
      fit();
      update();
      save.disabled = false;
    };
    task.postMessage({ inspection: o });
  };
}
