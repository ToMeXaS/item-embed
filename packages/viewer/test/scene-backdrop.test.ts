import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildSceneObject, sceneGeometry, sceneOffsetY } from '../src/scene/scene-backdrop';
import type { SceneBuffersJson, SceneMeshJson } from '@mcr/core/wire';

const b64 = (a: Float32Array | Uint8Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
/** One quad: the up face of the origin block. */
const oneQuad = (): SceneBuffersJson => ({
  quads: 1,
  position: b64(Float32Array.from([-0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5])),
  uv: b64(Float32Array.from([0, 0, 1, 0, 1, 1, 0, 1])),
  color: b64(Uint8Array.from([255, 255, 255, 255, 255, 255, 255, 255, 255, 128, 128, 128])),
});
const empty: SceneBuffersJson = { quads: 0, position: '', uv: '', color: '' };

describe('sceneGeometry', () => {
  it('decodes positions and UVs, adds two triangles per quad, and turns sRGB colours linear', () => {
    const g = sceneGeometry(oneQuad());
    expect(g.getAttribute('position').count).toBe(4);
    expect(Array.from(g.getAttribute('position').array.slice(0, 3))).toEqual([-0.5, 0.5, -0.5]);
    expect(Array.from(g.getIndex()!.array)).toEqual([0, 3, 2, 0, 2, 1]);
    const c = g.getAttribute('color');
    expect(c.getX(0)).toBeCloseTo(1);
    expect(c.getX(3)).toBeCloseTo(new THREE.Color().setRGB(128 / 255, 0, 0, THREE.SRGBColorSpace).r);
  });
});

describe('buildSceneObject', () => {
  it('makes one unlit mesh per non-empty group, the translucent one after and without depth writes', () => {
    const mesh: SceneMeshJson = { size: [1, 1, 1], origin: [0, 0, 0], atlas: { png: '', width: 1, height: 1 }, groups: { opaque: oneQuad(), translucent: oneQuad() }, warnings: [] };
    const group = buildSceneObject(mesh, new THREE.Texture());
    const [opaque, translucent] = group.children as THREE.Mesh[];
    expect(opaque.name).toBe('scene-opaque');
    expect(opaque.material).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(translucent.name).toBe('scene-translucent');
    expect((translucent.material as THREE.Material).depthWrite).toBe(false);
    expect(translucent.renderOrder).toBe(1);
    const onlyOpaque = buildSceneObject({ ...mesh, groups: { opaque: oneQuad(), translucent: empty } }, new THREE.Texture());
    expect(onlyOpaque.children).toHaveLength(1);
  });
});

describe('sceneOffsetY (where the scene sits under the item or player)', () => {
  // The scene's origin block is centred on the orbit centre: its floor (the ground, for a //copy made standing there)
  // is at y = -0.5. The player view draws the player's feet at y = -1 (player-object.ts).
  const ORIGIN_FLOOR = -0.5;
  const PLAYER_FEET = -1;
  it('puts the player\'s feet on the origin block\'s floor, not half a block into the ground', () => {
    expect(ORIGIN_FLOOR + sceneOffsetY('player')).toBe(PLAYER_FEET);
  });
  it('leaves the scene where it is for an item (it floats at the origin block\'s centre)', () => {
    expect(sceneOffsetY('item')).toBe(0);
  });
});
