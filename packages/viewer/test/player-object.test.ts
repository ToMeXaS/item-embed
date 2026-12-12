import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildPlayerObject, idlePose } from '../src/scene/player-object';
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

  it('draws worn equipment from both sides, like the game (armorCutoutNoCull); the skin from the front only', () => {
    const material = (name: string) => ((root.getObjectByName(name)!.children[0] as THREE.Mesh).material as THREE.Material);
    // an elytra paints only its outer face: from the front the game shows that face's back, through the clear inside
    expect(material('part:helmet:humanoid:0:head').side).toBe(THREE.DoubleSide);
    expect(material('part:head').side).toBe(THREE.FrontSide);
    expect(material('part:arm_r').side).toBe(THREE.FrontSide);
  });

  /** Where an object is in the player's space (the root's), as its matrix's translation. */
  const inPlayer = (r: THREE.Object3D, obj: THREE.Object3D) => {
    r.updateMatrixWorld(true);
    const m = new THREE.Matrix4().copy(r.matrixWorld).invert().multiply(obj.matrixWorld);
    return new THREE.Vector3().setFromMatrixPosition(m).toArray().map((v) => Math.round(v * 1e6) / 1e6);
  };

  it('attaches held items to their arm bone, where their player-space matrix puts them', () => {
    const held = root.getObjectByName('held:mainhand')!;
    expect(held.matrixAutoUpdate).toBe(false);
    expect(held.parent!.name).toBe('bone:arm_r'); // so it moves with the arm
    expect(inPlayer(root, held)).toEqual([-0.375, 0.75, 0.125]);
    expect(held.userData.glint).toBe(true);
    expect(held.children).toHaveLength(1); // the item object
  });

  it('attaches a head item (helmet slot) to the head bone the same way', () => {
    const withHead: PlayerMeshJson = { ...mesh, held: [...mesh.held, { slot: 'helmet', bone: 'head', matrix: [0.625, 0, 0, 0, 0, 0.625, 0, 0, 0, 0, 0.625, 0, 0, 1.75, 0, 1], mesh: itemMesh }] };
    const r = buildPlayerObject(withHead, new THREE.Texture(), [new THREE.Texture(), new THREE.Texture()]);
    const head = r.getObjectByName('held:helmet')!;
    expect(head.parent!.name).toBe('bone:head');
    expect(inPlayer(r, head)).toEqual([0, 1.75, 0]);
    expect(head.userData.glint).toBe(true);
  });
});

describe('idlePose (Minecraft\'s idle arm bob, AnimationUtils.bobModelPart)', () => {
  const withLeft: PlayerMeshJson = { ...mesh, parts: [...mesh.parts, { name: 'arm_l', bone: 'arm_l', pivot: [5, 22, 0], quads: [quad(2)], glint: false }] };
  const fresh = () => buildPlayerObject(withLeft, new THREE.Texture(), [new THREE.Texture()]);
  /** The game's bob at `seconds`: zRot (outward) and xRot amounts for the right arm (the left mirrors them). */
  const bob = (seconds: number) => {
    const ticks = seconds * 20;
    return { out: Math.cos(ticks * 0.09) * 0.05 + 0.05, sway: Math.sin(ticks * 0.067) * 0.05 };
  };

  it('swings both arms outward, away from the body, and mirrored', () => {
    const r = fresh();
    for (const t of [0, 0.7, 3.1]) {
      idlePose(r, t);
      const right = r.getObjectByName('bone:arm_r')!; // at -x
      const left = r.getObjectByName('bone:arm_l')!; // at +x
      // a hand hanging down moves out to its own side: -x for the right arm (negative z turn), +x for the left
      expect(right.rotation.z).toBeCloseTo(-bob(t).out, 9);
      expect(left.rotation.z).toBeCloseTo(bob(t).out, 9);
      expect(right.rotation.x).toBeCloseTo(-left.rotation.x, 9);
      expect(Math.abs(right.rotation.x)).toBeCloseTo(Math.abs(bob(t).sway), 9);
    }
  });

  it('keeps the arms within the game\'s small range (0 to 0.1 rad outward)', () => {
    const r = fresh();
    for (let t = 0; t < 30; t += 0.37) {
      idlePose(r, t);
      const z = -r.getObjectByName('bone:arm_r')!.rotation.z;
      expect(z).toBeGreaterThanOrEqual(0);
      expect(z).toBeLessThanOrEqual(0.1 + 1e-9);
    }
  });

  it('moves a held item with its arm', () => {
    const r = fresh();
    const held = r.getObjectByName('held:mainhand')!;
    idlePose(r, 0); // the widest outward swing
    r.updateMatrixWorld(true);
    expect(new THREE.Vector3().setFromMatrixPosition(held.matrixWorld).x).toBeLessThan(-0.375); // out, away from the body
  });

  it('leaves the head and body still', () => {
    const r = fresh();
    idlePose(r, 1.3);
    expect(r.getObjectByName('bone:head')!.rotation.toArray().slice(0, 3)).toEqual([0, 0, 0]);
  });
});
