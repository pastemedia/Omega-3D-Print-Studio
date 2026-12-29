import { turntableSolid, estimateAxis } from "./turntable.mjs";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { mesh } from "./model.mjs";
import { pictureSolid } from "./picture.mjs";

export function picturePanel(bed, commit) {
  const $ = (id) => document.getElementById(id);
  const dialog = $("photoDialog"),
    file = $("photoFile"),
    stage = $("photoStage"),
    status = $("photoStatus"),
    apply = $("photoApply");
  let images = [],
    lastTurn,
    model,
    object,
    renderer,
    camera,
    controls,
    scene,
    timer,
    revision = 0;
  const draw = () => renderer.render(scene, camera);
  let cancelJob;
  function construct(frames, options) {
    if (!options.carve) return turntableSolid(frames, options);
    status.textContent = "Intersecting silhouettes…";
    return new Promise((resolve, reject) => {
      const worker = new Worker("hollow.js", { type: "module" });
      const finish = ({ solid, error }) => {
        worker.terminate();
        cancelJob = undefined;
        if (error) reject(Error(error));
        else resolve(solid);
      };
      cancelJob = () => finish({});
      worker.onmessage = ({ data }) => finish(data);
      worker.onerror = () =>
        finish({ error: "Construction failed. Reduce detail and retry." });
      worker.postMessage({ frames, options });
    });
  }
  function clear() {
    cancelJob?.();
    $("photoFrames").classList.remove("aligned");
    model = null;
    apply.disabled = true;
    if (object) {
      scene.remove(object);
      object.geometry.dispose();
      object.material.dispose();
      object = null;
      draw();
    }
  }
  async function rebuild() {
    clearTimeout(timer);
    clear();
    if (!images.length) return;
    const image = images[0];
    try {
      const mode = $("photoMode").value;
      const size = $("photoSize").valueAsNumber;
      const resolution = Number($("photoResolution").value);
      const sample = (image) => {
        const scale = resolution / Math.max(image.width, image.height);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(2, Math.round(image.width * scale));
        canvas.height = Math.max(2, Math.round(image.height * scale));
        const ctx = canvas.getContext("2d");
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        return ctx.getImageData(0, 0, canvas.width, canvas.height);
      };
      const turn = mode === "turntable";
      if (!turn && images.length > 1)
        throw Error("Select one file for a flat panel.");
      const frames = turn ? images.map(sample) : [];
      const alignment = $("photoAlignment").value;
      const axis =
        !turn || frames.length === 1 || alignment === "centre"
          ? 0.5
          : alignment === "auto"
            ? estimateAxis(frames, {
                threshold: $("photoThreshold").valueAsNumber,
                light: $("photoForeground").value === "light",
              })
            : $("photoAxis").valueAsNumber / 100;
      const body = turn
        ? await construct(frames, {
            axis,
            size,
            threshold: $("photoThreshold").valueAsNumber,
            carve: $("photoShape").value === "carve",

            light: $("photoForeground").value === "light",
            smooth: Number($("photoSmooth").value),
          })
        : pictureSolid(sample(image), {
            size,
            base: $("photoBase").valueAsNumber,
            rise: $("photoRise").valueAsNumber,
            mode,
            smooth: Number($("photoSmooth").value),
            threshold: $("photoThreshold").valueAsNumber,
          });
      if (!body) return;
      if (turn && frames.length > 1) {
        $("photoFrames").classList.add("aligned");
        for (const canvas of images)
          canvas.parentElement.style.setProperty(
            "--axis",
            50 + 100 * (axis - 0.5) * Math.min(1, canvas.ratio) + "%",
          );
      }
      if (!turn) {
        // Preserve the original aspect ratio independently of raster rounding.
        const longest = Math.max(image.ratio, 1);
        body.w = (size * image.ratio) / longest;
        body.d = size / longest;
        if (Math.min(body.w, body.d) < 1)
          throw Error("The short side must reach 1 mm.");
      }
      if (!renderer) {
        renderer = new T.WebGLRenderer({ antialias: true });
        stage.append(renderer.domElement);
        scene = new T.Scene();
        scene.background = new T.Color(0x111a24);
        camera = new T.PerspectiveCamera(35, 1, 0.001, 100);
        camera.up.set(0, 0, 1);
        camera.position.set(0.45, -0.9, 2);
        const key = new T.DirectionalLight(0xfff4db, 3);
        key.position.set(-3, 2, 1.5);
        const fill = new T.DirectionalLight(0xfff9ed, 2.1);
        fill.position.set(2, -3, 3);
        scene.add(fill);
        scene.add(key, new T.HemisphereLight(0xe6f6ff, 0x75879b, 1.2));
        controls = new OrbitControls(camera, renderer.domElement);
        controls.addEventListener("change", draw);
      }
      if (lastTurn !== turn) {
        controls.reset();
        if (turn) camera.position.set(0.85, -2, 0.58);
        controls.update();
        lastTurn = turn;
      }
      camera.aspect = stage.clientWidth / stage.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(stage.clientWidth, stage.clientHeight, false);
      object = mesh(body);
      object.position.set(0, 0, 0);
      object.scale.setScalar(
        Math.min(1, camera.aspect) / Math.max(size, body.h),
      );
      scene.add(object);
      draw();
      const dimensions = [body.w, body.d, body.h];
      const fits = dimensions.every((n, i) => n <= bed()[i]);
      status.textContent =
        (turn
          ? images.length === 1
            ? "Revolved · "
            : images.length +
              " views · Axis " +
              (100 * axis).toFixed(1) +
              "% · "
          : "") +
        dimensions.map((n) => n.toFixed(2)).join(" × ") +
        " mm · " +
        (body.faces.length / 3).toLocaleString() +
        " triangles" +
        (fits ? "" : " · Reduce size to fit the selected printer.");
      model = body;
      apply.disabled = !fits;
    } catch (error) {
      status.textContent = error.message;
    }
  }
  $("photoOpen").onclick = () => {
    $("photoSize").value = Math.max(
      5,
      Math.min(100, Math.floor(Math.min(...bed().slice(0, 2)))),
    );
    dialog.showModal();
    lastTurn = undefined;
  };
  $("photoClose").onclick = () => dialog.close();
  dialog.onclose = () => {
    revision++;
    clearTimeout(timer);
    clear();
    images = [];
    $("photoFrames").replaceChildren();
    file.value = "";
    status.textContent = "Choose a PNG, JPEG or WebP picture.";
  };
  file.onchange = async () => {
    const id = ++revision;
    const sources = Array.from(file.files).sort((a, b) =>
      a.name.localeCompare(b.name, "en", { numeric: true }),
    );
    clear();
    images = [];
    $("photoFrames").replaceChildren();
    if (!sources.length) return;
    try {
      if (sources.length > 24) throw Error("Select up to 24 pictures.");
      if (sources.length > 1) {
        $("photoMode").value = "turntable";
        updateOptions();
      }
      const frames = [];
      for (const source of sources) {
        if (
          !["image/png", "image/jpeg", "image/webp"].includes(source.type) ||
          source.size > 24000000
        )
          throw Error("Choose a PNG, JPEG or WebP file up to 24 MB.");
        status.textContent = "Reading picture…";
        const bitmap = await createImageBitmap(source, {
          imageOrientation: "from-image",
        });
        if (revision !== id) {
          bitmap.close();
          return;
        }
        try {
          const frame = document.createElement("canvas");
          const scale = Math.min(
            1,
            432 / Math.max(bitmap.width, bitmap.height),
          );
          frame.width = Math.max(1, Math.round(bitmap.width * scale));
          frame.height = Math.max(1, Math.round(bitmap.height * scale));
          frame.ratio = bitmap.width / bitmap.height;
          const ctx = frame.getContext("2d");
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(bitmap, 0, 0, frame.width, frame.height);
          frame.title = String(frames.length + 1) + " · " + source.name;
          frames.push(frame);
        } finally {
          bitmap.close();
        }
      }
      images = frames;
      $("photoFrames").replaceChildren(
        ...frames.map((canvas, i) => {
          const label = document.createElement("span");
          label.append(canvas, String(i + 1));
          return label;
        }),
      );
      rebuild();
    } catch (error) {
      if (revision === id) status.textContent = error.message;
    }
  };
  function updateOptions() {
    const turn = $("photoMode").value === "turntable";
    $("photoFrames").hidden = !turn;
    $("axisRow").hidden = $("photoAlignment").value !== "manual";
    $("turnOptions").hidden = !turn;
    $("flatHelp").hidden = turn;
    for (const id of ["photoBase", "photoRise"])
      $(id).closest("label").hidden = turn;
    $("photoThresholdRow").hidden = !turn && $("photoMode").value !== "logo";
  }
  dialog.oninput = (e) => {
    if (e.target === file) return;
    updateOptions();
    cancelJob?.();
    apply.disabled = true;
    clearTimeout(timer);
    timer = setTimeout(rebuild, 120);
  };
  apply.onclick = () => {
    if (model && !apply.disabled && commit(model)) dialog.close();
  };
}
