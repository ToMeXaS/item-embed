import * as THREE from 'three';

const vertexShader = /* glsl */ `
  varying vec2 vPos;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vPos = position.xy + position.z * 0.5;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D glint;
  uniform sampler2D map;
  uniform float time;
  varying vec2 vPos;
  varying vec2 vUv;
  void main() {
    if (texture2D(map, vUv).a < 0.1) discard;
    float a = radians(10.0);
    vec2 p = mat2(cos(a), -sin(a), sin(a), cos(a)) * vPos * 0.5;
    vec3 c = texture2D(glint, p + vec2(time * 0.125, 0.0)).rgb;
    gl_FragColor = vec4(c * 0.75, 1.0);
  }
`;

/** Additive scrolling overlay drawn on top of the item's own geometry. */
export function createGlint(geometry: THREE.BufferGeometry, texture: THREE.Texture, atlas: THREE.Texture) {
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  const material = new THREE.ShaderMaterial({
    uniforms: { glint: { value: texture }, map: { value: atlas }, time: { value: 0 } },
    vertexShader,
    fragmentShader,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'glint';
  mesh.renderOrder = 1;
  return { mesh, update: (seconds: number) => void (material.uniforms.time.value = seconds) };
}

/** Adds a glint overlay for each mesh child of `item`; returns the updaters to tick every frame. */
export function addGlints(item: THREE.Object3D, glintTexture: THREE.Texture, atlas: THREE.Texture): { update(seconds: number): void }[] {
  const updaters: { update(seconds: number): void }[] = [];
  for (const child of [...item.children] as THREE.Mesh[]) {
    const g = createGlint(child.geometry, glintTexture, atlas);
    item.add(g.mesh);
    updaters.push(g);
  }
  return updaters;
}
