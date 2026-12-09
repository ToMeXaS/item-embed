import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { hitsModel, modelPointAt, pointerNdc } from '../src/scene/cursor-zoom';

describe('cursor zoom', () => {
  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
  camera.position.set(0, 0, 3.2);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const root = new THREE.Group();
  root.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshBasicMaterial()));
  root.updateMatrixWorld();

  it('maps a pointer position to normalized device coordinates', () => {
    const rect = { left: 100, top: 50, width: 400, height: 200 };
    expect(pointerNdc(300, 150, rect)).toEqual({ x: 0, y: 0 });
    expect(pointerNdc(100, 50, rect)).toEqual({ x: -1, y: 1 });
    expect(pointerNdc(500, 250, rect)).toEqual({ x: 1, y: -1 });
  });

  it('knows whether the pointer is over the model', () => {
    expect(hitsModel(camera, root, { x: 0, y: 0 })).toBe(true);
    expect(hitsModel(camera, root, { x: 0.9, y: 0.9 })).toBe(false);
  });

  it('gives the 3D point of the model under the pointer (the front face of the box)', () => {
    const p = modelPointAt(camera, root, { x: 0, y: 0 })!;
    expect(p.x).toBeCloseTo(0);
    expect(p.z).toBeCloseTo(0.25);
    expect(modelPointAt(camera, root, { x: 0.9, y: 0.9 })).toBeNull();
  });

  it('ignores hidden parts', () => {
    const hidden = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    mesh.visible = false;
    hidden.add(mesh);
    hidden.updateMatrixWorld();
    expect(hitsModel(camera, hidden, { x: 0, y: 0 })).toBe(false);
  });
});
