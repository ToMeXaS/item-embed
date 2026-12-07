import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildPlayerObject } from '../src/scene/player-object';
import { quadsToGeometry } from '../src/scene/item-object';
import type { MeshQuad, PlayerMeshJson } from '@mcr/core/wire';

const quad = (z: number): MeshQuad => ({ positions: [0, 32, z, 8, 32, z, 8, 24, z, 0, 24, z], uvs: [0, 0, 1, 0, 1, 1, 0, 1], normal: [0, 0, 1], tint: 0xffffff, shade: true });
const itemMesh = { item: 'minecraft:stick', quads: [quad(8)], atlas: { png: '', width: 1, height: 1 }, glint: true, display: {}, guiLight: 'front', resolvedModels: [], warnings: [] } as PlayerMeshJson['held'][number]['mesh'];

const mesh: PlayerMeshJson = {
  parts: [
    { name: 'head', bone: 'head', pivot: [0, 24, 0], quads: [quad(4)], glint: false },
    { name: 'helmet:humanoid:0:head', bone: 'head', pivot: [0, 24, 0], quads: [quad(5)], glint: true },
    { name: 'arm_r', bone: 'arm_r', pivot: [-5, 22, 0], quads: [quad(2)], glint: false },
  ],
  held: [{ slot: 'mainhand', bone: 'arm_r', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.375, 0.75, 0.125, 1], mesh: itemMesh }],
  atlas: { png: '', width: 1, height: 1 },
  slim: false,
  warnings: [],
  skin: { source: 'default', model: 'classic' },
};

describe('quadsToGeometry origin', () => {
  it('defaults to item centring and accepts a pivot origin', () => {
    expect(Array.from(quadsToGeometry([quad(8)]).getAttribute('position').array.slice(0, 3))).toEqual([-0.5, 1.5, 0]);
    expect(Array.from(quadsToGeometry([quad(4)], [0, 24, 0]).getAttribute('position').array.slice(0, 3))).toEqual([0, 0.5, 0.25]);
  });
});

describe('buildPlayerObject', () => {
  const root = buildPlayerObject(mesh, new THREE.Texture(), [new THREE.Texture()]);

  it('groups parts under bone groups placed at their pivots', () => {
    expect(root.name).toBe('player');
    expect(root.position.y).toBe(-1);
    const head = root.getObjectByName('bone:head')!;
    expect(head.position.toArray()).toEqual([0, 1.5, 0]);
    expect(head.children.map((c) => c.name)).toEqual(['part:head', 'part:helmet:humanoid:0:head']);
    expect(root.getObjectByName('part:helmet:humanoid:0:head')!.userData.glint).toBe(true);
    expect(root.getObjectByName('bone:arm_r')!.position.toArray()).toEqual([-5 / 16, 22 / 16, 0]);
  });

  it('attaches held items with their matrix', () => {
    const held = root.getObjectByName('held:mainhand')!;
    expect(held.matrixAutoUpdate).toBe(false);
    expect(held.matrix.elements.slice(12, 15)).toEqual([-0.375, 0.75, 0.125]);
    expect(held.userData.glint).toBe(true);
    expect(held.children).toHaveLength(1); // the item object
  });

  it('attaches a head item (helmet slot) by its matrix too', () => {
    const withHead: PlayerMeshJson = { ...mesh, held: [...mesh.held, { slot: 'helmet', bone: 'head', matrix: [0.625, 0, 0, 0, 0, 0.625, 0, 0, 0, 0, 0.625, 0, 0, 1.75, 0, 1], mesh: itemMesh }] };
    const r = buildPlayerObject(withHead, new THREE.Texture(), [new THREE.Texture(), new THREE.Texture()]);
    const head = r.getObjectByName('held:helmet')!;
    expect(head.parent).toBe(r);
    expect(head.matrix.elements.slice(12, 15)).toEqual([0, 1.75, 0]);
    expect(head.userData.glint).toBe(true);
  });
});
