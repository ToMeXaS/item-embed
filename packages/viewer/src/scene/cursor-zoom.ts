import * as THREE from 'three';

/** A pointer position as normalized device coordinates (-1..1, y up) within `rect`. */
export function pointerNdc(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }): { x: number; y: number } {
  return {
    x: ((clientX - rect.left) / rect.width) * 2 - 1,
    y: 1 - ((clientY - rect.top) / rect.height) * 2,
  };
}

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();

const shown = (o: THREE.Object3D | null): boolean => {
  for (let n = o; n; n = n.parent) if (!n.visible) return false;
  return true;
};

/** The nearest visible point of the model under `root` beneath the pointer (in NDC), in world space, or null. */
export function modelPointAt(camera: THREE.Camera, root: THREE.Object3D, pointer: { x: number; y: number }): THREE.Vector3 | null {
  raycaster.setFromCamera(ndc.set(pointer.x, pointer.y), camera);
  // the raycaster ignores `visible`: skip hits on hidden parts (and parts under hidden groups)
  const hit = raycaster.intersectObject(root, true).find((h) => shown(h.object));
  return hit ? hit.point.clone() : null;
}

/** Whether the pointer (in NDC) is over a visible part of the model under `root`. */
export function hitsModel(camera: THREE.Camera, root: THREE.Object3D, pointer: { x: number; y: number }): boolean {
  return modelPointAt(camera, root, pointer) !== null;
}
