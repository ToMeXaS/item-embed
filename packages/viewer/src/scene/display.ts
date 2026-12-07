import * as THREE from 'three';
import type { Transform } from '@mcr/core/wire';

const IDENTITY: Transform = { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] };
const rad = THREE.MathUtils.degToRad;

/** Minecraft applies translate → rotate (XYZ) → scale, which is three.js's compose order. */
export function applyDisplay(target: THREE.Object3D, t: Transform | undefined): void {
  const { translation, rotation, scale } = t ?? IDENTITY;
  target.position.set(translation[0] / 16, translation[1] / 16, translation[2] / 16);
  target.rotation.set(rad(rotation[0]), rad(rotation[1]), rad(rotation[2]), 'XYZ');
  target.scale.set(scale[0], scale[1], scale[2]);
}
