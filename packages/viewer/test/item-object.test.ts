import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildItemObject, quadsToGeometry } from '../src/scene/item-object';
import { applyDisplay } from '../src/scene/display';
import type { ItemMeshJson, MeshQuad } from '@mcr/core/wire';

const quad = (shade: boolean, tint = 0xffffff): MeshQuad => ({
  positions: [0, 16, 16, 16, 16, 16, 16, 0, 16, 0, 0, 16],
  uvs: [0, 0, 1, 0, 1, 1, 0, 1],
  normal: [0, 0, 1],
  tint,
  shade,
});

describe('quadsToGeometry', () => {
  it('builds 4 vertices and 2 CCW triangles per quad in centred units', () => {
    const g = quadsToGeometry([quad(true, 0xff0000)]);
    expect(g.getAttribute('position').count).toBe(4);
    expect(Array.from(g.getIndex()!.array)).toEqual([0, 3, 2, 0, 2, 1]);
    expect(Array.from(g.getAttribute('position').array.slice(0, 3))).toEqual([-0.5, 0.5, 0.5]);
    const color = Array.from(g.getAttribute('color').array.slice(0, 3));
    expect(color).toEqual([1, 0, 0]);
  });

  it('CCW winding faces the quad normal', () => {
    const g = quadsToGeometry([quad(true)]);
    const p = g.getAttribute('position');
    const v = (i: number) => new THREE.Vector3().fromBufferAttribute(p, i);
    const n = new THREE.Vector3().crossVectors(v(3).sub(v(0)), v(2).sub(v(0))).normalize();
    expect(n.z).toBeCloseTo(1);
  });
});

describe('buildItemObject', () => {
  it('splits shaded and flat quads into two meshes', () => {
    const mesh = { quads: [quad(true), quad(false), quad(false)] } as ItemMeshJson;
    const group = buildItemObject(mesh, new THREE.Texture());
    expect(group.children.map((c) => c.name).sort()).toEqual(['flat', 'shaded']);
  });

  it('draws translucent quads (stained glass) in their own blended mesh, after the solid ones', () => {
    const mesh = { quads: [quad(true), { ...quad(true), translucent: true }] } as ItemMeshJson;
    const group = buildItemObject(mesh, new THREE.Texture());
    const glass = group.getObjectByName('shaded-translucent') as THREE.Mesh;
    const solid = group.getObjectByName('shaded') as THREE.Mesh;
    const m = glass.material as THREE.Material;
    expect(m.transparent).toBe(true);
    expect(m.depthWrite).toBe(false);
    expect((solid.material as THREE.Material).transparent).toBe(false);
    expect(glass.renderOrder).toBeGreaterThan(solid.renderOrder);
  });
});

describe('applyDisplay', () => {
  it('applies translation/16, XYZ degrees and scale', () => {
    const o = new THREE.Object3D();
    applyDisplay(o, { translation: [16, 0, 0], rotation: [0, 90, 0], scale: [2, 2, 2] });
    expect(o.position.x).toBe(1);
    expect(o.rotation.y).toBeCloseTo(Math.PI / 2);
    expect(o.rotation.order).toBe('XYZ');
    expect(o.scale.x).toBe(2);
    applyDisplay(o, undefined);
    expect(o.scale.x).toBe(1);
  });
});
