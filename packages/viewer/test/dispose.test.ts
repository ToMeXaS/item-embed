import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { buildItemObject } from '../src/scene/item-object';
import { createGlint } from '../src/scene/glint';
import { disposeObject } from '../src/scene/dispose';
import type { ItemMeshJson, MeshQuad } from '@mcr/core/wire';

const quad = (shade: boolean): MeshQuad => ({
  positions: [0, 16, 16, 16, 16, 16, 16, 0, 16, 0, 0, 16],
  uvs: [0, 0, 1, 0, 1, 1, 0, 1],
  normal: [0, 0, 1],
  tint: 0xffffff,
  shade,
});

describe('disposeObject', () => {
  it('disposes geometries, materials and textures once', () => {
    const atlas = new THREE.Texture();
    const glintTex = new THREE.Texture();
    const item = buildItemObject({ quads: [quad(true), quad(false)] } as ItemMeshJson, atlas);
    const meshes = [...item.children] as THREE.Mesh[];
    for (const child of meshes) item.add(createGlint(child.geometry, glintTex, atlas).mesh);
    const all = [...item.children] as THREE.Mesh[];

    const geoms = new Set(all.map((m) => m.geometry));
    const geomSpies = [...geoms].map((g) => vi.spyOn(g, 'dispose'));
    const matSpies = all.map((m) => vi.spyOn(m.material as THREE.Material, 'dispose'));
    const atlasSpy = vi.spyOn(atlas, 'dispose');
    const glintSpy = vi.spyOn(glintTex, 'dispose');

    disposeObject(item);

    for (const s of geomSpies) expect(s).toHaveBeenCalledTimes(1);
    for (const s of matSpies) expect(s).toHaveBeenCalledTimes(1);
    expect(atlasSpy).toHaveBeenCalledTimes(1);
    expect(glintSpy).toHaveBeenCalledTimes(1);
  });
});
