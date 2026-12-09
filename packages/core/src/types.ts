export type ErrorCode = 'UNKNOWN_ITEM' | 'BAD_COMPONENTS' | 'BAD_MANIFEST' | 'PACK_NOT_FOUND' | 'UNSUPPORTED_SPECIAL' | 'INTERNAL';
export type WarningCode =
  | 'UNSUPPORTED_SPECIAL' | 'MISSING_MODEL' | 'MISSING_TEXTURE' | 'UNSUPPORTED_PROPERTY' | 'INVALID_GEOMETRY'
  | 'NOT_EQUIPPABLE' | 'SKIN_FALLBACK' | 'NO_3D_FORM';
export interface Warning { code: WarningCode; message: string }

export type Vec3 = [number, number, number];
export type FaceName = 'down' | 'up' | 'north' | 'south' | 'west' | 'east';
export const FACE_NAMES: FaceName[] = ['down', 'up', 'north', 'south', 'west', 'east'];

export interface ModelFace { uv?: [number, number, number, number]; texture: string; rotation?: number; tintindex?: number }
/**
 * Element rotation in either model format:
 * - legacy (≤ 1.21.11 vanilla): `{ origin, axis, angle, rescale? }`
 * - multi-axis (newer format, emitted by Nexo/Blockbench): `{ origin, x?, y?, z?, rescale? }` in degrees
 */
export interface ElementRotation {
  origin: Vec3;
  axis?: 'x' | 'y' | 'z';
  angle?: number;
  x?: number;
  y?: number;
  z?: number;
  rescale?: boolean;
}
export interface ModelElement { from: Vec3; to: Vec3; rotation?: ElementRotation; shade?: boolean; faces: Partial<Record<FaceName, ModelFace>> }

export interface Transform { rotation: Vec3; translation: Vec3; scale: Vec3 }
export const DISPLAY_CONTEXTS = [
  'thirdperson_righthand', 'thirdperson_lefthand', 'firstperson_righthand', 'firstperson_lefthand',
  'gui', 'head', 'ground', 'fixed', 'on_shelf',
] as const;
export type DisplayContext = (typeof DISPLAY_CONTEXTS)[number];

export interface ResolvedModel {
  id: string;
  generated: boolean;
  elements: ModelElement[];
  textures: Record<string, string>;
  display: Partial<Record<DisplayContext, Transform>>;
  guiLight: 'front' | 'side';
}

/** One quad in model units (0–16). positions: 4 corners × xyz (TL, TR, BR, BL seen from outside). uvs: 4 × uv in atlas space. */
export interface MeshQuad {
  positions: number[];
  uvs: number[];
  normal: Vec3;
  tint: number;
  shade: boolean;
  /** Present (true) when the texture is partly see-through (stained glass, ice): drawn blended, after solid faces. */
  translucent?: true;
}
