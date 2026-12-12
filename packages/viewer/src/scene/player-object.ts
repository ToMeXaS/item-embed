import * as THREE from 'three';
import type { PlayerMeshJson } from '@mcr/core/wire';
import { buildItemObject, quadsToGeometry } from './item-object';

/**
 * Player parts are absolute (pixels, feet at 0). Each bone becomes a group at its pivot so poses can rotate it.
 * Held items (and a head item) hang off their bone, with their player-space matrix (block units) made relative to
 * the bone's pivot: they sit where the matrix says and move with the arm or head.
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
    // Worn equipment (parts named "<slot>:<layer>:…") is drawn from both sides, as the game's armorCutoutNoCull does:
    // an elytra paints only its outer face, which the game shows from the front too, through the clear inside.
    const equipment = /^(helmet|chestplate|leggings|boots):/.test(part.name);
    const material = new THREE.MeshLambertMaterial({ map: atlas, vertexColors: true, alphaTest: 0.1, side: equipment ? THREE.DoubleSide : THREE.FrontSide });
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
    const bone = bones.get(held.bone);
    if (bone) {
      wrapper.matrix.premultiply(new THREE.Matrix4().makeTranslation(bone.position.clone().negate()));
      bone.add(wrapper);
    } else {
      root.add(wrapper);
    }
  });
  return root;
}

/**
 * Minecraft's idle animation at `seconds`: the arms bob, as AnimationUtils.bobModelPart does for the player model
 * (right arm +1, left arm -1, with age in ticks): zRot += side * (cos(ticks * 0.09) * 0.05 + 0.05), a slow outward
 * swing of 0 to 0.1 rad; xRot += side * sin(ticks * 0.067) * 0.05, a small sway. The game's model space has x and y
 * flipped against ours: the outward swing turns each arm towards its own side, and the sway's sign flips.
 */
export function idlePose(player: THREE.Object3D, seconds: number): void {
  const ticks = seconds * 20;
  const out = Math.cos(ticks * 0.09) * 0.05 + 0.05;
  const sway = Math.sin(ticks * 0.067) * 0.05;
  for (const [name, side] of [['bone:arm_r', 1], ['bone:arm_l', -1]] as const) {
    const arm = player.getObjectByName(name);
    if (!arm) continue;
    arm.rotation.z = Math.sign(arm.position.x) * out; // a hanging hand moves out to the arm's side
    arm.rotation.x = -side * sway;
  }
}
