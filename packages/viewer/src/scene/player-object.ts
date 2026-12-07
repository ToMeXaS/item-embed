import * as THREE from 'three';
import type { PlayerMeshJson } from '@mcr/core/wire';
import { buildItemObject, quadsToGeometry } from './item-object';

/**
 * Player parts are absolute (pixels, feet at 0). Each bone becomes a group at its pivot so future poses can
 * rotate it; held items keep their full player-space matrix (block units) on the root.
 */
export function buildPlayerObject(mesh: PlayerMeshJson, atlas: THREE.Texture, heldAtlases: THREE.Texture[]): THREE.Group {
  const root = new THREE.Group();
  root.name = 'player';
  root.position.y = -1; // centre the 2-block-tall player on the origin
  const bones = new Map<string, THREE.Group>();
  for (const part of mesh.parts) {
    let bone = bones.get(part.bone);
    if (!bone) {
      bone = new THREE.Group();
      bone.name = `bone:${part.bone}`;
      bone.position.set(part.pivot[0] / 16, part.pivot[1] / 16, part.pivot[2] / 16);
      bones.set(part.bone, bone);
      root.add(bone);
    }
    const group = new THREE.Group();
    group.name = `part:${part.name}`;
    group.userData.glint = part.glint;
    const material = new THREE.MeshLambertMaterial({ map: atlas, vertexColors: true, alphaTest: 0.1 });
    group.add(new THREE.Mesh(quadsToGeometry(part.quads, part.pivot), material));
    bone.add(group);
  }
  mesh.held.forEach((held, i) => {
    const wrapper = new THREE.Group();
    wrapper.name = `held:${held.slot}`;
    wrapper.matrixAutoUpdate = false;
    wrapper.matrix.fromArray(held.matrix);
    wrapper.userData.glint = held.mesh.glint;
    wrapper.add(buildItemObject(held.mesh, heldAtlases[i]));
    root.add(wrapper);
  });
  return root;
}
