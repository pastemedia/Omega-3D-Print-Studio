import * as T from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { finishes, preset } from "./finish.mjs";
const $ = (id: string) => document.getElementById(id) as any;

function material(color) {
  const m = new T.MeshPhysicalMaterial({ color, clearcoatRoughness: 0.18 });
  // Perturb shading along build Z only. Fade lines below the pixel scale.
  const spacing = { value: 0 };
  m.userData.spacing = spacing;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.omegaSpacing = spacing;
    shader.vertexShader =
      "varying float omegaHeight;\n" +
      shader.vertexShader.replace(
        "#include <project_vertex>",
        `
 omegaHeight=(modelMatrix*vec4(transformed,1.0)).z;
 #include <project_vertex>`,
      );
    shader.fragmentShader =
      "varying float omegaHeight; uniform float omegaSpacing;\n" +
      shader.fragmentShader.replace(
        "#include <normal_fragment_maps>",
        `
 #include <normal_fragment_maps>
 if(omegaSpacing>0.0){
 float t=omegaHeight/omegaSpacing;
 float fade=1.0-smoothstep(0.25,0.65,fwidth(t));
 vec3 up=mat3(viewMatrix)*vec3(0.,0.,1.);
 normal=normalize(normal+(up-normal*dot(up,normal))*(.24*fade*sin(6.2831853*t)));
 }`,
      );
  };
  return m;
}
export function materialPanel(state, edit, download) {
  const panel = $("renderDialog"),
    stage = $("renderStage"),
    scene = new T.Scene(),
    camera = new T.PerspectiveCamera(34, 1, 0.01, 100000);
  const bodies = new T.Group();
  const floor = new T.Mesh(
    new T.PlaneGeometry(),
    new T.ShadowMaterial({ opacity: 0.29 }),
  );
  const light = new T.DirectionalLight(0xfff2e6, 2.2);
  const fill = new T.DirectionalLight(0xc5dbff, 1.1);
  floor.receiveShadow = true;
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  light.shadow.bias = -0.00015;
  scene.add(bodies, light, light.target, fill, fill.target, floor);
  camera.up.set(0, 0, 1);
  let renderer, orbit, project, drafts, index, frameId, span;
  const focus = new T.Vector3();
  const sliders = ["roughness", "metalness", "coat"];
  const finish = $("finishName"),
    pick = $("finishBody");
  for (const name of Object.keys(finishes)) finish.add(new Option(name, name));
  function draw() {
    if (!panel.open || frameId) return;
    frameId = requestAnimationFrame(() => {
      frameId = 0;
      if (panel.open) renderer.render(scene, camera);
    });
  }
  function resize() {
    if (!panel.open) return;
    const w = stage.clientWidth,
      h = stage.clientHeight;
    camera.aspect = 4 / 3;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    draw();
  }
  function setup() {
    if (renderer) return;
    renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    stage.append(renderer.domElement);
    const env = new RoomEnvironment(),
      pmrem = new T.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(env, 0.035).texture;
    scene.environmentRotation.x = Math.PI / 2;
    env.dispose();
    pmrem.dispose();
    orbit = new OrbitControls(camera, renderer.domElement);
    orbit.addEventListener("change", draw);
    new ResizeObserver(resize).observe(stage);
  }
  function lights() {
    const angle = (+$("lightAngle").value * Math.PI) / 180;
    const bg = $("renderBackground").value;
    scene.background =
      bg === "Transparent"
        ? null
        : new T.Color(bg === "Paper" ? 0xe8edf2 : 0x182433);
    floor.visible = bg !== "Transparent";
    light.target.position.copy(focus);
    fill.target.position.copy(focus);
    light.position
      .set(Math.cos(angle), Math.sin(angle), 1.5)
      .multiplyScalar(span * 2)
      .add(focus);
    fill.position
      .set(-Math.cos(angle), -Math.sin(angle), 0.45)
      .multiplyScalar(span)
      .add(focus);
    scene.environmentRotation.z = angle;
    renderer.toneMappingExposure = +$("renderExposure").value;
    draw();
  }
  function fit() {
    const bounds = new T.Box3();
    bodies.children.forEach((obj, i) => {
      obj.visible = !$("renderSolo").checked || i === index;
      if (obj.visible) bounds.expandByObject(obj, true);
    });
    bounds.getCenter(focus);
    span = bounds.getSize(new T.Vector3()).length();
    floor.position.set(focus.x, focus.y, bounds.min.z - span * 0.0002);
    floor.scale.setScalar(span * 12);
    const shadow = light.shadow.camera;
    Object.assign(shadow, {
      left: -span * 0.7,
      right: span * 0.7,
      top: span * 0.7,
      bottom: -span * 0.7,
      near: span,
      far: span * 6,
    });
    shadow.updateProjectionMatrix();
    light.shadow.normalBias = 0.0005 * span;
    orbit.target.copy(focus);
    camera.position
      .set(0.74, -1, 0.59)
      .normalize()
      .multiplyScalar((span * 1.53) / Math.min(1, camera.aspect))
      .add(focus);
    orbit.update();
    lights();
  }
  function paint(i) {
    const m = bodies.children[i].material,
      f = drafts[i];
    m.roughness = f.roughness;
    m.metalness = f.metalness;
    m.clearcoat = f.coat;
    m.userData.spacing.value = f.layer;
    draw();
  }
  function sync() {
    const f = drafts[index];
    finish.value = f.name;
    $("finishLayer").value = String(f.layer);
    for (const key of sliders) {
      $(key).value = f[key];
      $(key + "Value").textContent = f[key].toFixed(2);
    }
    paint(index);
  }
  for (const key of sliders)
    $(key).oninput = () => {
      drafts[index][key] = +$(key).value;
      sync();
    };
  finish.onchange = () => {
    drafts[index] = { ...preset(finish.value), layer: drafts[index].layer };
    sync();
  };
  $("finishLayer").onchange = () => {
    drafts[index].layer = +$("finishLayer").value;
    sync();
  };
  pick.onchange = () => {
    index = +pick.value;
    sync();
    if ($("renderSolo").checked) fit();
  };
  $("finishAll").onclick = () =>
    drafts.forEach((_, i) => {
      drafts[i] = { ...drafts[index] };
      paint(i);
    });
  $("renderSave").onclick = () => {
    if (
      edit(() =>
        project.parts.forEach((o, i) => {
          o.finish = { ...drafts[i] };
        }),
      )
    )
      panel.close();
  };
  $("renderCancel").onclick = () => panel.close();
  $("renderSolo").onchange = $("renderFit").onclick = fit;
  $("lightAngle").oninput =
    $("renderExposure").oninput =
    $("renderBackground").onchange =
      lights;
  $("renderPNG").onclick = () => {
    const w = 2048,
      h = Math.round(w / camera.aspect);
    try {
      renderer.setSize(w, h, false);
      renderer.render(scene, camera);
      renderer.domElement.toBlob((blob) => {
        if (blob) download("render.png", blob);
        else $("renderNote").textContent = "Image export failed.";
      }, "image/png");
    } finally {
      resize();
    }
  };
  panel.onclose = () => {
    for (const obj of bodies.children) obj.material.dispose();
    bodies.clear();
    renderer?.renderLists.dispose();
    drafts = project = null;
  };
  $("renderOpen").onclick = () => {
    const current = state();
    project = current.project;
    index = Math.max(0, current.selected);
    if (!project.parts.length) return;
    panel.showModal();
    setup();
    pick.replaceChildren();
    drafts = project.parts.map((part, i) => {
      pick.add(
        new Option(
          i + 1 + " · " + (part.feature?.type || part.kind),
          String(i),
        ),
      );
      const src = current.objects.children[i];
      const obj = new T.Mesh(src.geometry, material(part.color));
      obj.position.copy(src.position);
      obj.quaternion.copy(src.quaternion);
      obj.castShadow = obj.receiveShadow = true;
      bodies.add(obj);
      return { ...(part.finish ?? preset()) };
    });
    pick.value = String(index);
    drafts.forEach((_, i) => paint(i));
    $("renderSolo").checked = false;
    resize();
    sync();
    fit();
  };
}
