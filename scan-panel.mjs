import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { zipSync, strToU8 } from "fflate";
import { part } from "./model.mjs";

export function scanSolid(scan, size) {
  if (!Number.isFinite(size) || size < 5 || size > 1000)
    throw Error("Set longest side between 5 and 1000 mm.");
  const vertices = scan.vertices.map((x) => x * size);
  const dims = new T.Box3().setFromArray(vertices).getSize(new T.Vector3());
  if (Math.min(...dims.toArray()) < 1)
    throw Error("Increase size to reach 1 mm on every axis.");
  return {
    ...part("Solid"),
    vertices,
    faces: scan.faces,
    w: dims.x,
    d: dims.y,
    h: dims.z,
  };
}

export function dimensionCheck(dims, axis, measured, printed) {
  if (!Number.isFinite(measured) || measured <= 0 || measured > 10000)
    throw Error("Enter a positive measurement up to 10,000 mm.");
  if (
    printed !== undefined &&
    (!Number.isFinite(printed) || printed <= 0 || printed > 10000)
  )
    throw Error("Enter a positive cooled print reading up to 10,000 mm.");
  const span = dims[axis];
  if (!Number.isFinite(span) || span <= 0) throw Error("Choose an axis.");
  const error = span - measured;
  return {
    axis: "XYZ"[axis],
    measuredMm: measured,
    ...(printed === undefined
      ? {}
      : {
          printedMm: printed,
          printMinusScanMm: printed - span,
          printMinusOriginalMm: printed - measured,
        }),
    scanMm: span,
    errorMm: error,
    errorPercent: (100 * error) / measured,
    scaleAxis: Math.abs(span - Math.max(...dims)) < 1e-6,
  };
}
export function scanArchive(
  { scan, atlas },
  size,
  dimensionCheck,
  dimensionChecks,
) {
  const { vertices, faces } = scanSolid(scan, size);
  const lines = ["mtllib scan.mtl", "o Scan"];
  for (let i = 0; i < vertices.length; i += 3)
    lines.push("v " + vertices.slice(i, i + 3).join(" "));
  for (let i = 0; i < scan.uv.length; i += 2)
    lines.push("vt " + scan.uv[i] + " " + scan.uv[i + 1]);
  lines.push("usemtl Photo");
  for (let i = 0; i < faces.length; i += 3)
    lines.push(
      "f " +
        faces
          .slice(i, i + 3)
          .map((v, j) => v + 1 + "/" + (i + j + 1))
          .join(" "),
    );
  return zipSync(
    {
      "scan.obj": strToU8(lines.join("\n")),
      "scan.mtl": strToU8("newmtl Photo\nKd 1 1 1\nmap_Kd atlas.jpg\n"),
      "atlas.jpg": new Uint8Array(atlas),
      "cameras.json": strToU8(
        JSON.stringify(
          {
            ...scan.report,
            dimensionCheck,
            dimensionChecks,
            units: "mm",
            cameras: scan.report.cameras.map((c) => ({
              ...c,
              position: c.position.map((x) => x * size),
            })),
          },
          null,
          2,
        ),
      ),
    },
    { level: 1 },
  );
}

export function scanPanel(bed, commit) {
  const $ = (id) => document.getElementById(id),
    dialog = $("scanDialog"),
    stage = $("scanStage"),
    status = $("scanStatus"),
    bridge = window.scanning;
  let result,
    busy = false,
    preview,
    renderer;
  const size = () => $("scanSize").valueAsNumber;
  let comparison;
  const readings = new Map();
  function update() {
    comparison = undefined;
    $("scanCheck").hidden = busy || !result;
    $("scanDifference").textContent = "";
    $("scanDetail").disabled = $("scanBackground").disabled = busy;
    $("scanPick").disabled = $("scanInstall").disabled = busy || !bridge;
    $("scanExport").disabled = $("scanAdd").disabled = true;
    $("scanCancel").textContent = busy ? "Stop" : "Close";
    $("scanCameras").disabled = busy || !result;
    if (busy || !result) return;
    try {
      const o = scanSolid(result.scan, size());
      const dims = [o.w, o.d, o.h];
      const fits = dims.every((n, i) => n <= bed()[i] + 1e-6);
      $("scanDims").textContent =
        dims.map((n) => n.toFixed(1)).join(" × ") +
        " mm" +
        (fits ? "" : " · Exceeds bed");
      const input = $("scanMeasured"),
        printed = $("scanPrinted");
      const axis = $("scanAxis").value;
      readings.delete(axis);
      $("scanDifference").textContent =
        "Check a different axis from the one used for scale.";
      if (printed.value && !input.value)
        $("scanDifference").textContent = "Enter the original span first.";
      if (input.value || input.validity.badInput) {
        try {
          comparison = dimensionCheck(
            dims,
            Number($("scanAxis").value),
            input.valueAsNumber,
            printed.value || printed.validity.badInput
              ? printed.valueAsNumber
              : undefined,
          );
          readings.set(axis, comparison);
          const signed = (x) => (x > 0 ? "+" : "") + x.toFixed(2);
          $("scanDifference").textContent = comparison.scaleAxis
            ? "Scale axis · select a shorter span for an independent check."
            : signed(comparison.errorMm) +
              " mm (" +
              signed(comparison.errorPercent) +
              "%) · scan minus measured";
          if (comparison.printedMm !== undefined)
            $("scanDifference").textContent +=
              " · Print − scan " +
              signed(comparison.printMinusScanMm) +
              " mm · Print − original " +
              signed(comparison.printMinusOriginalMm) +
              " mm";
        } catch (e) {
          $("scanDifference").textContent = e.message;
        }
      }
      $("scanExport").disabled = false;
      $("scanAdd").disabled = !fits;
    } catch (error) {
      $("scanDims").textContent = error.message;
    }
  }
  async function show(data) {
    const { vertices, faces, uv, report } = data.scan;
    const bitmap = await createImageBitmap(
      new Blob([data.atlas], { type: "image/jpeg" }),
      { imageOrientation: "flipY" },
    );
    const map = new T.Texture(bitmap);
    map.colorSpace = T.SRGBColorSpace;
    map.needsUpdate = true;
    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(
      36,
      stage.clientWidth / stage.clientHeight,
      0.005,
      200,
    );
    camera.up.set(0, 0, 1);
    camera.position.set(0.7, -2.6, 1.1);
    if (!renderer) {
      renderer = new T.WebGLRenderer({ antialias: true });
      stage.replaceChildren(renderer.domElement);
    }
    renderer.setSize(stage.clientWidth, stage.clientHeight, false);
    renderer.setClearColor(0x101923);
    const positions = new T.Float32BufferAttribute(vertices, 3);
    const geometry = new T.BufferGeometry();
    geometry.setAttribute(
      "position",
      new T.Float32BufferAttribute(
        faces.flatMap((id) => [
          positions.getX(id),
          positions.getY(id),
          positions.getZ(id),
        ]),
        3,
      ),
    );
    geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    const material = new T.MeshBasicMaterial({ map });
    scene.add(new T.Mesh(geometry, material));
    const markers = new T.Group();
    for (const { position, worldToCameraRotation: R } of report.cameras) {
      const arrow = new T.ArrowHelper(
        new T.Vector3(...R[2]),
        new T.Vector3(...position),
        0.19,
        0x60efd2,
        0.08,
        0.05,
      );
      markers.add(arrow);
    }
    scene.add(markers);
    const controls = new OrbitControls(camera, renderer.domElement);
    const draw = () => renderer.render(scene, camera);
    controls.addEventListener("change", draw);
    $("scanCameras").checked = false;
    $("scanCameras").onchange = () => {
      markers.visible = $("scanCameras").checked;
      camera.position.setLength(
        markers.visible
          ? Math.max(
              3,
              ...markers.children.map((m) => m.position.length() * 3.6),
            )
          : 2.9,
      );
      controls.update();
      draw();
    };
    $("scanCameras").onchange();
    preview = () => {
      controls.dispose();
      geometry.dispose();
      material.dispose();
      map.dispose();
      bitmap.close();
      markers.children.forEach((m) => m.dispose());
      renderer.clear();
      $("scanCameras").onchange = null;
    };
    status.textContent =
      report.cameras.length +
      "/" +
      report.total +
      " cameras · " +
      report.pairs +
      " stereo pairs · " +
      report.reprojectionPx.toFixed(2) +
      " px reprojection error · " +
      Math.round(100 * report.coverage) +
      "% texture coverage · " +
      report.grid +
      "³ · " +
      (faces.length / 3).toLocaleString() +
      " triangles";
    result = data;
  }
  function clear() {
    preview?.();
    preview = result = null;
    readings.clear();
    $("scanPrinted").value = $("scanMeasured").value = "";
    $("scanDims").textContent = "";
  }
  async function run(mode) {
    if (busy) return;
    busy = true;
    update();
    status.textContent =
      mode === "install" ? "Preparing installation…" : "Choose photographs…";
    try {
      const data = await bridge.run(mode, $("scanDetail").value);
      if (data.error) throw Error(data.error);
      if (data.scan) {
        clear();
        await show(data);
      } else
        status.textContent = data.installed
          ? "Engine installed. Choose your photographs."
          : "Cancelled.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      update();
    }
  }
  bridge?.progress((text) => {
    if (busy) status.textContent = text;
  });
  $("scanOpen").onclick = () => {
    dialog.showModal();
    status.textContent = bridge
      ? "Choose overlapping photographs to begin."
      : "Reconstruction requires the Windows desktop app.";
    update();
  };
  $("scanBackground").onchange = () => {
    const ref = $("scanBackground").value === "reference";
    $("scanReferenceHelp").hidden = !ref;
    $("scanAutoHelp").hidden = ref;
    $("scanPick").textContent = ref
      ? "Choose empty scene first"
      : "Choose 8–48 photos";
  };
  $("scanInstall").onclick = () => run("install");
  $("scanPick").onclick = () => run($("scanBackground").value);
  $("scanCancel").onclick = () => (busy ? bridge.cancel() : dialog.close());
  dialog.oncancel = (e) => {
    if (busy) {
      e.preventDefault();
      bridge.cancel();
    }
  };
  dialog.onclose = clear;
  $("scanAxis").oninput = () => {
    const last = readings.get($("scanAxis").value);
    $("scanMeasured").value = last?.measuredMm ?? "";
    $("scanPrinted").value = last?.printedMm ?? "";
    update();
  };
  $("scanSize").oninput = () => {
    readings.clear();
    $("scanPrinted").value = "";
    update();
  };
  $("scanPrinted").oninput = $("scanMeasured").oninput = update;
  $("scanAdd").onclick = () => {
    if (commit(scanSolid(result.scan, size()))) dialog.close();
  };
  $("scanExport").onclick = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob(
        [
          scanArchive(
            result,
            size(),
            comparison,
            Array.from(readings.values()),
          ),
        ],
        {
          type: "application/zip",
        },
      ),
    );
    link.download = "Omega-scan.zip";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  };
}
