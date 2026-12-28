import { brushSurface } from "./brush-surface.mjs";
import * as T from "three";

// Shading only. Geometry is borrowed from the active viewport or preview.
export function footprint(source, options, radius) {
  const uniforms = {
    focus: { value: new T.Vector3() },
    direction: { value: new T.Vector3() },
    radius: { value: radius },
    plane: { value: source.position.x },
    mirror: { value: options.mirror },
    front: { value: options.frontOnly },
    ramp: {
      value:
        options.falloff === "Linear" ? 1 : options.falloff === "Sharp" ? 2 : 0,
    },
    pressure: { value: 1 },
  };
  const material = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    vertexShader: `
 varying vec3 world, surfaceNormal;
 void main(){
 vec4 p=modelMatrix*vec4(position,1.);
 world=p.xyz;
 surfaceNormal=mat3(modelMatrix)*normal;
 gl_Position=projectionMatrix*viewMatrix*p;
 }`,
    fragmentShader: `
 varying vec3 world, surfaceNormal;
 uniform vec3 focus,direction;
 uniform float radius,plane,pressure;
 uniform bool mirror,front;
 uniform int ramp;
 void main(){
 vec3 delta=world-focus;
 vec3 n=direction;
 vec3 reflected=world-vec3(2.*plane-focus.x,focus.yz);
 if(mirror && dot(reflected,reflected)<dot(delta,delta)){
 delta=reflected;
 n.x=-n.x;
 }
 float t=1.-length(delta)/radius;
 if(t<=0. || (front && dot(surfaceNormal,n)<=0.)) discard;
 float f=ramp==1?t:ramp==2?t*t:smoothstep(0.,1.,t);
 gl_FragColor=vec4(1.,.48,.06,.12+.63*f*pressure);
 }`,
  });
  const overlay = new T.Mesh(source.geometry, material);
  overlay.renderOrder = 9;
  function follow(body) {
    overlay.geometry = body.geometry;
    overlay.position.copy(body.position);
    overlay.quaternion.copy(body.quaternion);
    overlay.scale.copy(body.scale);
  }
  follow(source);
  return {
    overlay,
    follow,
    move(point, normal, pressure) {
      uniforms.focus.value.copy(point);
      uniforms.direction.value.copy(normal);
      uniforms.pressure.value = pressure;
    },
  };
}

// Evaluate against the original mesh. Never read preview positions back into
// picking, undo, the worker or the exported geometry.
const previewModes = [
  "Raise",
  "Carve",
  "Flatten",
  "Crease",
  "Pinch",
  "Inflate",
  "Deflate",
  "Smooth",
];
export function gpuAvailable(renderer, action, dynamic) {
  return (
    !dynamic &&
    renderer.capabilities.maxVertexUniforms >= 384 &&
    previewModes.includes(action)
  );
}
export function gpuStroke(s, renderer) {
  const mode = previewModes.indexOf(s.action);
  const { strength, falloff, mirror, dynamic, frontOnly } = s.options;
  if (
    !gpuAvailable(renderer, s.action, dynamic) ||
    !(strength >= 0.01 && strength <= 10 && s.radius >= 0.5 && s.radius <= 100)
  )
    return;
  const source = s.object;
  const surface = mode >= 5 || frontOnly;
  if (surface) brushSurface(source.geometry);
  const points = new Float32Array(128 * 4),
    directions = new Float32Array(128 * 3);
  const uniforms = {
    omegaMin: { value: new T.Vector3(1e20, 1e20, 1e20) },
    omegaMax: { value: new T.Vector3(-1e20, -1e20, -1e20) },
    omegaPoints: { value: points },
    omegaDirections: { value: directions },
    omegaCount: { value: 0 },
    omegaFront: { value: frontOnly },
    omegaMode: { value: mode },
    omegaRadius: { value: s.radius },
    omegaStrength: { value: strength },
    omegaMirror: { value: mirror },
    omegaPlane: { value: source.position.x },
    omegaRamp: {
      value: falloff === "Linear" ? 1 : falloff === "Sharp" ? 2 : 0,
    },
  };
  const shader = `
 ${surface ? "#define OMEGA_SURFACE" : ""}
 #ifdef OMEGA_SURFACE
 attribute vec3 omegaNormal,omegaMeanDelta;
 uniform bool omegaFront;
 #endif
 uniform vec3 omegaMin,omegaMax;
 uniform vec4 omegaPoints[128];
 uniform vec3 omegaDirections[128];
 uniform int omegaCount,omegaMode,omegaRamp;
 uniform float omegaStrength,omegaRadius,omegaPlane;
 uniform bool omegaMirror;
 vec3 omegaPreview(vec3 local){
   if(omegaCount==0)return local;
   vec3 p=(modelMatrix*vec4(local,1.)).xyz;
   float best=omegaRadius*omegaRadius;
   vec3 delta=vec3(0.),n=vec3(0.);
   float weight=0.;
   for(int side=0;side<2;side++){
     if(side==1&&!omegaMirror)break;
     vec3 qpos=p;
     if(side==1)qpos.x=2.*omegaPlane-p.x;
     if(any(lessThan(qpos,omegaMin-omegaRadius))||any(greaterThan(qpos,omegaMax+omegaRadius)))continue;
     for(int i=0;i<128;i++){
       if(i>=omegaCount)break;
       vec4 q=omegaPoints[i];
       if(side==1)q.x=2.*omegaPlane-q.x;
       vec3 d=q.xyz-p;
       float dist=dot(d,d);
       if(dist<best){
         best=dist;delta=d;weight=q.w;n=omegaDirections[i];
         if(side==1)n.x=-n.x;
       }
     }
   }
   if(weight<=0.)return local;
   #ifdef OMEGA_SURFACE
   vec3 outward=mat3(modelMatrix)*omegaNormal;
   if(omegaFront&&dot(outward,n)<=0.)return local;
   #endif
   float t=1.-sqrt(best)/omegaRadius;
   float f=(omegaRamp==1?t:omegaRamp==2?t*t:smoothstep(0.,1.,t))*omegaStrength*weight;
   vec3 shift=n*(omegaMode==1?-f:f);
   if(omegaMode==2)shift=n*dot(delta,n)*min(1.,f);
   if(omegaMode==3)shift=delta*min(.6,.25*f)-n*f*f/(omegaStrength*weight);
   if(omegaMode==4)shift=delta*min(.7,.25*f);
   #ifdef OMEGA_SURFACE
   if(omegaMode==5)return local+omegaNormal*f;
   if(omegaMode==6)return local-omegaNormal*f;
   if(omegaMode==7)return local+omegaMeanDelta*min(.8,f);
   #endif
   return local+inverse(mat3(modelMatrix))*shift;
 }
`;
  const material = source.material.clone();
  material.flatShading = true;
  material.customProgramCacheKey = () => "omega-sculpt-preview-2-" + surface;
  material.onBeforeCompile = (program) => {
    Object.assign(program.uniforms, uniforms);
    program.vertexShader =
      shader +
      program.vertexShader.replace(
        "#include <begin_vertex>",
        "vec3 transformed=omegaPreview(position);",
      );
  };
  const body = new T.Mesh(source.geometry, material);
  body.position.copy(source.position);
  body.quaternion.copy(source.quaternion);
  body.scale.copy(source.scale);
  body.frustumCulled = false;
  body.visible = false;
  const tint = s.tint.overlay.material;
  if (surface)
    Object.assign(tint.defaultAttributeValues, {
      omegaNormal: [0, 0, 0],
      omegaMeanDelta: [0, 0, 0],
    });
  Object.assign(tint.uniforms, uniforms);
  tint.vertexShader =
    shader +
    tint.vertexShader.replace(
      "vec4(position,1.)",
      "vec4(omegaPreview(position),1.)",
    );
  return {
    body,
    show() {
      const sample = s.samples.at(-1),
        i = s.samples.length - 1;
      const point = new T.Vector3(...sample.point);
      uniforms.omegaMin.value.min(point);
      uniforms.omegaMax.value.max(point);
      points.set(sample.point, 4 * i);
      points[4 * i + 3] = sample.pressure;
      directions.set(sample.normal, 3 * i);
      uniforms.omegaCount.value = i + 1;
      body.visible = true;
      source.material.visible = false;
      s.overlay.visible = false;
      s.tint.follow(source);
    },
    hide() {
      uniforms.omegaCount.value = 0;
      body.visible = false;
      s.overlay.visible = true;
    },
  };
}
