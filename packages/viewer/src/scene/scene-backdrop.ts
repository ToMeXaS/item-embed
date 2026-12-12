import * as THREE from 'three';
import type { SceneBuffersJson, SceneMeshJson } from '@mcr/core/wire';

function bytesOf(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** sRGB byte → linear float, as three.js expects vertex colours. */
const LINEAR = Array.from({ length: 256 }, (_, v) => new THREE.Color().setRGB(v / 255, 0, 0, THREE.SRGBColorSpace).r);

/** One draw group of a scene as geometry: 4 vertices per quad (TL, TR, BR, BL), two CCW triangles each. */
export function sceneGeometry(b: SceneBuffersJson): THREE.BufferGeometry {
  const position = new Float32Array(bytesOf(b.position).buffer);
  const uv = new Float32Array(bytesOf(b.uv).buffer);
  const srgb = bytesOf(b.color);
  const color = new Float32Array(srgb.length);
  for (let i = 0; i < srgb.length; i++) color[i] = LINEAR[srgb[i]];
  const index = new Uint32Array(b.quads * 6);
  for (let q = 0; q < b.quads; q++) {
    const v = q * 4;
    index.set([v, v + 3, v + 2, v, v + 2, v + 1], q * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeBoundingSphere();
  return g;
}

/**
 * How far the scene is moved up (+) or down (-) under what is shown. Its origin block is centred on the orbit centre,
 * so the ground (the origin block's floor, for a //copy made standing there) is at y = -0.5. An item floats at the
 * centre; a player's feet are at y = -1 (player-object.ts), so for a player the scene drops half a block and the feet
 * stand on the ground instead of in it. The camera keeps orbiting the player's centre.
 */
export function sceneOffsetY(view: 'item' | 'player'): number {
  return view === 'player' ? -0.5 : 0;
}

/**
 * How far the scene is turned about the vertical axis (radians) for the uploader's facing (Minecraft yaw degrees,
 * saved with the scene): in the player view the player looks the way the uploader looked (the model faces +z); in
 * the item view the camera does (it looks down -z), so the build is seen as it was from where they stood.
 */
export function sceneRotationY(view: 'item' | 'player', facing: number | undefined): number {
  if (facing === undefined) return 0;
  return ((view === 'player' ? facing : facing + 180) * Math.PI) / 180;
}

/**
 * The scene as unlit meshes: face shading is baked into the vertex colours, so the item's lights must not touch it.
 * Translucent faces are drawn after the rest without writing depth, like the game's translucent layer.
 */
export function buildSceneObject(mesh: SceneMeshJson, atlas: THREE.Texture): THREE.Group {
  const group = new THREE.Group();
  group.userData.facing = mesh.facing; // the view turns the scene by it (sceneRotationY)
  for (const translucent of [false, true]) {
    const buffers = translucent ? mesh.groups.translucent : mesh.groups.opaque;
    if (buffers.quads === 0) continue;
    const material = new THREE.MeshBasicMaterial({ map: atlas, vertexColors: true, alphaTest: 0.1, ...(translucent ? { transparent: true, depthWrite: false } : {}) });
    const m = new THREE.Mesh(sceneGeometry(buffers), material);
    m.name = translucent ? 'scene-translucent' : 'scene-opaque';
    m.renderOrder = translucent ? 1 : 0;
    group.add(m);
  }
  return group;
}
