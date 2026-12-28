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
