import { boxQuads, type BoxSpec, type TextureRef } from './box';
import type { Quad } from '../geometry';
import type { Vec3 } from '../types';

export type Bone = 'head' | 'body' | 'arm_r' | 'arm_l' | 'leg_r' | 'leg_l' | 'wing_r' | 'wing_l';
export type ArmorSlot = 'helmet' | 'chestplate' | 'leggings' | 'boots';

/** Pivots (joint positions) per bone; parts are absolute, pivots are kept for future poses. */
export function bonePivots(slim: boolean): Record<Bone, Vec3> {
  const armY = slim ? 21.5 : 22;
  return {
    head: [0, 24, 0], body: [0, 24, 0],
    arm_r: [-5, armY, 0], arm_l: [5, armY, 0],
    leg_r: [-1.9, 12, 0], leg_l: [1.9, 12, 0],
    wing_r: [-5, 24, -2], wing_l: [5, 24, -2],
  };
}

export interface PartSpec { name: string; bone: Bone; box: BoxSpec }

const HEAD: Pick<BoxSpec, 'from' | 'size'> = { from: [-4, 24, -4], size: [8, 8, 8] };
const BODY: Pick<BoxSpec, 'from' | 'size'> = { from: [-4, 12, -2], size: [8, 12, 4] };
const LEG_R: Pick<BoxSpec, 'from' | 'size'> = { from: [-3.9, 0, -2], size: [4, 12, 4] };
const LEG_L: Pick<BoxSpec, 'from' | 'size'> = { from: [-0.1, 0, -2], size: [4, 12, 4] };
const ARM_R_CLASSIC: Pick<BoxSpec, 'from' | 'size'> = { from: [-8, 12, -2], size: [4, 12, 4] };
const ARM_L_CLASSIC: Pick<BoxSpec, 'from' | 'size'> = { from: [4, 12, -2], size: [4, 12, 4] };
const ARM_R_SLIM: Pick<BoxSpec, 'from' | 'size'> = { from: [-7, 11.5, -2], size: [3, 12, 4] };
const ARM_L_SLIM: Pick<BoxSpec, 'from' | 'size'> = { from: [4, 11.5, -2], size: [3, 12, 4] };

/** Skin layers. Legacy 64×32 skins have no overlays except the hat and reuse the right limbs mirrored. */
export function skinParts(slim: boolean, legacy: boolean): PartSpec[] {
  if (legacy) {
    return [
      { name: 'head', bone: 'head', box: { ...HEAD, uv: [0, 0] } },
      { name: 'hat', bone: 'head', box: { ...HEAD, uv: [32, 0], inflate: 0.5 } },
      { name: 'body', bone: 'body', box: { ...BODY, uv: [16, 16] } },
      { name: 'arm_r', bone: 'arm_r', box: { ...ARM_R_CLASSIC, uv: [40, 16] } },
      { name: 'arm_l', bone: 'arm_l', box: { ...ARM_L_CLASSIC, uv: [40, 16], mirror: true } },
      { name: 'leg_r', bone: 'leg_r', box: { ...LEG_R, uv: [0, 16] } },
      { name: 'leg_l', bone: 'leg_l', box: { ...LEG_L, uv: [0, 16], mirror: true } },
    ];
  }
  const armR = slim ? ARM_R_SLIM : ARM_R_CLASSIC;
  const armL = slim ? ARM_L_SLIM : ARM_L_CLASSIC;
  return [
    { name: 'head', bone: 'head', box: { ...HEAD, uv: [0, 0] } },
    { name: 'hat', bone: 'head', box: { ...HEAD, uv: [32, 0], inflate: 0.5 } },
    { name: 'body', bone: 'body', box: { ...BODY, uv: [16, 16] } },
    { name: 'jacket', bone: 'body', box: { ...BODY, uv: [16, 32], inflate: 0.25 } },
    { name: 'arm_r', bone: 'arm_r', box: { ...armR, uv: [40, 16] } },
    { name: 'sleeve_r', bone: 'arm_r', box: { ...armR, uv: [40, 32], inflate: 0.25 } },
    { name: 'arm_l', bone: 'arm_l', box: { ...armL, uv: [32, 48] } },
    { name: 'sleeve_l', bone: 'arm_l', box: { ...armL, uv: [48, 48], inflate: 0.25 } },
    { name: 'leg_r', bone: 'leg_r', box: { ...LEG_R, uv: [0, 16] } },
    { name: 'pants_r', bone: 'leg_r', box: { ...LEG_R, uv: [0, 32], inflate: 0.25 } },
    { name: 'leg_l', bone: 'leg_l', box: { ...LEG_L, uv: [16, 48] } },
    { name: 'pants_l', bone: 'leg_l', box: { ...LEG_L, uv: [0, 48], inflate: 0.25 } },
  ];
}

export interface PieceGeometry { bone: Bone; quads(tex: TextureRef, tint: number, extraInflate?: number): Quad[] }

function boxPiece(bone: Bone, box: BoxSpec): PieceGeometry {
  return { bone, quads: (tex, tint, extra = 0) => boxQuads({ ...box, inflate: (box.inflate ?? 0) + extra }, tex, tint) };
}

/** Armour uses the classic (4-wide) humanoid model on a 64×32 equipment texture, whatever the skin's arms. */
export function armorPieces(slot: ArmorSlot): PieceGeometry[] {
  const inflate = slot === 'leggings' ? 0.5 : 1;
  const head = boxPiece('head', { ...HEAD, uv: [0, 0], inflate });
  const body = boxPiece('body', { ...BODY, uv: [16, 16], inflate });
  const armR = boxPiece('arm_r', { ...ARM_R_CLASSIC, uv: [40, 16], inflate });
  const armL = boxPiece('arm_l', { ...ARM_L_CLASSIC, uv: [40, 16], inflate, mirror: true });
  const legR = boxPiece('leg_r', { ...LEG_R, uv: [0, 16], inflate });
  const legL = boxPiece('leg_l', { ...LEG_L, uv: [0, 16], inflate, mirror: true });
  switch (slot) {
    case 'helmet': return [head];
    case 'chestplate': return [body, armR, armL];
    case 'leggings': return [body, legR, legL];
    case 'boots': return [legR, legL];
  }
}

const deg = (d: number) => (d * Math.PI) / 180;

/** Rotates p around pivot: X first, then Y, then Z (Minecraft's ZYX pose, converted to our axes). */
function rotateAround(p: Vec3, pivot: Vec3, rx: number, ry: number, rz: number): Vec3 {
  let [x, y, z] = [p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2]];
  [y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
  [x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
  [x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)];
  return [x + pivot[0], y + pivot[1], z + pivot[2]];
}

/**
 * Elytra wings (vanilla ElytraModel, standing pose): 10×20×2 boxes at UV (22,0), inflate 1, pivots at the
 * shoulders 2 px behind the body (the wings layer's 0.125-block offset). Minecraft's x=15°, z=∓15° become
 * x=15°, z=±15° in our axes.
 */
export function wingPieces(): PieceGeometry[] {
  const wing = (bone: 'wing_l' | 'wing_r', pivot: Vec3, rz: number, mirror: boolean): PieceGeometry => ({
    bone,
    quads: (tex, tint, extra = 0) =>
      boxQuads({ from: [-5, 4, -4], size: [10, 20, 2], uv: [22, 0], inflate: 1 + extra, mirror }, tex, tint).map((q) => ({
        ...q,
        positions: q.positions.map((p) => rotateAround(p, pivot, deg(15), 0, deg(rz))) as Quad['positions'],
        normal: rotateAround(q.normal, [0, 0, 0], deg(15), 0, deg(rz)),
      })),
  });
  return [wing('wing_l', [5, 24, -2], 15, false), wing('wing_r', [-5, 24, -2], -15, true)];
}
