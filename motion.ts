import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { motionFrame, csvReport } from "./motion.mjs";
const $ = (id: string) => document.getElementById(id) as any;

export function motionPanel(getState, download) {
  const dialog = $("study"),
    stage = $("motionStage"),
    slider = $("motionSlider"),
    play = $("motionPlay"),
    save = $("motionSave"),
    status = $("motionStatus");
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(38, 1, 0.1, 10000);
  const bodies = new T.Group(),
    light = new T.DirectionalLight(0xffffff, 2.3);
  light.position.set(3, -5, 8);
  camera.up.set(0, 0, 1);
  scene.add(bodies, light, new T.HemisphereLight(0xffffff, 0x8694ba, 1.6));
  let renderer,
    orbit,
    task,
    timeout,
    timer,
    options,
    frame,
    result,
    originals,
    project,
    index,
    axisLine;
  const render = () => renderer.render(scene, camera);
  function stop() {
    clearInterval(timer);
    play.textContent = "Play";
    timer = null;
  }
  function cancel() {
    stop();
    clearTimeout(timeout);
    task?.terminate();
    task = null;
    $("motionRun").disabled = false;
  }
  function pose(value) {
    const transform = frame.transform(value);
    bodies.children.forEach((obj, i) => {
      obj.matrix.copy(originals[i]);
      if (frame.moving[i]) obj.matrix.premultiply(transform);
      obj.matrixWorldNeedsUpdate = true;
    });
  }
  function fit() {
    const bounds = new T.Box3();
    for (const sample of result?.samples ?? [{ value: 0 }]) {
      pose(sample.value);
      bounds.union(new T.Box3().setFromObject(bodies));
    }
    const center = bounds.getCenter(new T.Vector3());
    const span = bounds.getSize(new T.Vector3()).length();
    orbit.target.copy(center);
    camera.position
      .set(0.7, -1, 0.8)
      .normalize()
      .multiplyScalar(span * 1.65)
      .add(center);
    if (axisLine) {
      scene.remove(axisLine);
      axisLine.geometry.dispose();
      axisLine.material.dispose();
      axisLine = null;
    }
    if (options.mode !== "Static") {
      const ends = [-1, 1].map((s) =>
        frame.pivot.clone().addScaledVector(frame.direction, s * span),
      );
      axisLine = new T.Line(
        new T.BufferGeometry().setFromPoints(ends),
        new T.LineBasicMaterial({ color: 0x78a7ff }),
      );
      scene.add(axisLine);
    }
    orbit.update();
  }
  function show() {
    const i = +slider.value;
    const { value, issues } = result?.samples[i] ?? { value: 0, issues: [] };
    pose(value);
    const rank = { Clearance: 1, Contact: 2, Overlap: 3 };
    const levels = bodies.children.map(() => 0);
    for (const hit of issues)
      for (const n of [hit.a, hit.b])
        levels[n] = Math.max(levels[n], rank[hit.kind]);
    for (const mark of $("motionTrack").children)
      mark.classList.toggle("current", mark.dataset.i === String(i));
    bodies.children.forEach((o, j) => {
      o.material.transparent = !!levels[j];
      o.material.opacity = levels[j] ? 0.68 : 1;
      o.material.color.set(
        [frame.moving[j] ? 0x53dac2 : 0x8299b5, 0xffce70, 0xff9c50, 0xff5569][
          levels[j]
        ],
      );
    });
    const unit = options.mode === "Hinge" ? "°" : " mm";
    $("motionPosition").textContent =
      options.mode === "Static"
        ? "Current pose"
        : "Sample " +
          i +
          " / " +
          (result ? result.samples.length - 1 : options.steps) +
          " · " +
          value.toFixed(options.adaptive ? 5 : 2) +
          unit;
    const entry = result?.samples[i]?.entry;
    $("motionHits").textContent =
      (entry
        ? "Overlap transition · " +
          entry.outside.toFixed(6) +
          unit +
          " outside → " +
          entry.inside.toFixed(6) +
          unit +
          " inside\n"
        : "") +
      (result?.samples[i]?.interval
        ? "Interval to " +
          result.samples[i].interval.end.toFixed(4) +
          unit +
          " · " +
          result.samples[i].interval.state +
          "\n"
        : "") +
      (issues
        .map(
          (h) =>
            "Body " +
            (h.a + 1) +
            " × " +
            (h.b + 1) +
            " · " +
            h.kind +
            " · " +
            (h.volume
              ? h.volume.toPrecision(5) + " mm³"
              : h.gap.toFixed(4) + " mm"),
        )
        .join("\n") ||
        (result
          ? "No overlap, contact or clearance violation at this pose."
          : ""));
    render();
  }
  function reset() {
    cancel();
    result = null;
    $("motionTrack").replaceChildren();
    save.disabled = play.disabled = slider.disabled = true;
    slider.value = 0;
    $("motionHits").textContent = "";
    $("motionPosition").textContent = "";
    const mode = $("motionMode").value;
    $("motionControls").hidden = mode === "Static";
    $("motionPivot").hidden = mode !== "Hinge";
    $("motionUnit").textContent =
      mode === "Hinge" ? "Rotation · °" : "Travel · mm";
    const field = (id) => $(id).valueAsNumber;
    options = {
      index,
      mode,
      axis: $("motionAxis").value,
      local: $("motionLocal").checked,
      group: $("motionGroup").checked,
      offset: mode === "Hinge" ? ["px", "py", "pz"].map(field) : [0, 0, 0],
      steps: mode === "Static" ? 1 : field("motionSteps"),
      travel: mode === "Static" ? 0 : field("motionTravel"),
      clearance: field("motionGap"),
      adaptive: mode !== "Static" && $("motionAdaptive").checked,
    };
    try {
      frame = motionFrame(project.parts, options);
      fit();
      show();
      status.textContent =
        mode === "Static"
          ? "Check all body pairs at the current pose."
          : "Preview only · Mates are held fixed outside the moving set.";
      return true;
    } catch (e) {
      status.textContent = e.message;
      $("motionRun").disabled = true;
      return false;
    }
  }
  $("motionRun").onclick = () => {
    if (!reset()) return;
    $("motionRun").disabled = true;
    status.textContent = "Building solids…";
    task = new Worker("hollow.js", { type: "module" });
    const fail = (message) => {
      cancel();
      status.textContent = message;
    };
    timeout = setTimeout(
      () => fail("Study timed out. Reduce intervals or simplify the mesh."),
      90000,
    );
    task.onerror = () => fail("Motion engine unavailable.");
    task.onmessage = ({ data }) => {
      if (data.error) return fail(data.error);
      if (data.done) {
        status.textContent = "Checking " + data.done + " / " + data.total;
        return;
      }
      cancel();
      result = data.result;
      const { samples, pairs } = result;
      if (samples.length > 1)
        samples.forEach(({ issues }, i) => {
          const mark = document.createElement("button");
          const kind =
            ["Overlap", "Contact", "Clearance"].find((k) =>
              issues.some((h) => h.kind === k),
            ) ??
            (samples[i].interval?.state === "Unresolved"
              ? "Unresolved"
              : "Clear");
          mark.className = kind;
          mark.dataset.i = String(i);
          mark.title = "Sample " + i + " · " + kind;
          mark.setAttribute("aria-label", mark.title);
          mark.onclick = () => {
            stop();
            slider.value = i;
            show();
          };
          $("motionTrack").append(mark);
        });
      slider.max = samples.length - 1;
      play.disabled = slider.disabled = samples.length === 1;
      save.disabled = false;
      const hits = samples.filter((s) => s.issues.length);
      const first = samples.findIndex((s) =>
        s.issues.some((h) => h.kind === "Overlap"),
      );
      slider.value =
        first >= 0
          ? first
          : Math.max(
              0,
              samples.findIndex((s) => s.issues.length),
            );
      status.textContent =
        pairs +
        (pairs === 1 ? " pair · " : " pairs · ") +
        hits.length +
        " / " +
        samples.length +
        " poses flagged" +
        (first >= 0
          ? " · First sampled overlap at " +
            samples[first].value.toFixed(4) +
            (options.mode === "Hinge" ? "°" : " mm")
          : " · No sampled overlap");
      if (result.intervals) {
        const unresolved = result.intervals.filter(
          (x) => x.state === "Unresolved",
        ).length;
        status.textContent +=
          " · " +
          result.probes +
          (result.probes === 1 ? " extra check · " : " extra checks · ") +
          unresolved +
          (unresolved === 1 ? " unresolved interval" : " unresolved intervals");
        if (unresolved && !hits.length)
          slider.value = samples.findIndex(
            (s) => s.interval?.state === "Unresolved",
          );
      }
      fit();
      show();
    };
    task.postMessage({ motion: { project, options } });
  };
  $("motionFields").oninput = reset;
  slider.oninput = () => {
    stop();
    show();
  };
  play.onclick = () => {
    if (timer) return stop();
    slider.value = 0;
    show();
    play.textContent = "Pause";
    timer = setInterval(() => {
      slider.value = +slider.value + 1;
      show();
      if (+slider.value >= +slider.max) stop();
    }, 160);
  };
  save.onclick = () => download("motion.csv", csvReport(result, options));
  $("motionClose").onclick = () => dialog.close();
  dialog.onclose = () => {
    cancel();
    for (const obj of bodies.children) {
      obj.material.dispose();
      for (const line of obj.children) {
        line.material.dispose();
        line.geometry.dispose();
      }
    }
    bodies.clear();
    renderer.renderLists.dispose();
    result = frame = project = originals = null;
  };
  $("motion").onclick = () => {
    const state = getState();
    project = state.project;
    index = state.index;
    $("motionSubject").textContent =
      "Body " + (index + 1) + " · " + project.parts[index].kind;
    $("motionGroup").disabled = !project.parts[index].group;
    $("motionGroup").checked = false;
    $("motionMode").value = "Static";
    originals = state.objects.children.map((o) => {
      const clone = new T.Mesh(
        o.geometry,
        new T.MeshStandardMaterial({ roughness: 0.52 }),
      );
      if (
        (o.geometry.index?.count ?? o.geometry.attributes.position.count) <
        60000
      ) {
        const outline = new T.LineSegments(
          new T.EdgesGeometry(o.geometry, 25),
          new T.LineBasicMaterial({
            color: 0xe4ebf6,
            opacity: 0.7,
            transparent: true,
            depthTest: false,
          }),
        );
        outline.renderOrder = 1;
        clone.add(outline);
      }
      clone.matrixAutoUpdate = false;
      bodies.add(clone);
      return o.matrixWorld.clone();
    });
    dialog.showModal();
    if (!renderer) {
      renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(2, devicePixelRatio));
      stage.append(renderer.domElement);
      orbit = new OrbitControls(camera, renderer.domElement);
      orbit.addEventListener("change", render);
      new ResizeObserver(() => {
        if (dialog.open) resize();
      }).observe(stage);
    }
    function resize() {
      camera.aspect = stage.clientWidth / stage.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(stage.clientWidth, stage.clientHeight, false);
      render();
    }
    resize();
    reset();
  };
}
