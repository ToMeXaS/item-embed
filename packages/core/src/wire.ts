import type { DisplayContext, ErrorCode, MeshQuad, Transform, Vec3, Warning } from './types';

export type { DisplayContext, ErrorCode, MeshQuad, Transform, Vec3, Warning } from './types';

/** JSON body of GET /api/item/:id/mesh. Binary fields are base64 PNGs. */
export interface ItemMeshJson {
  item: string;
  quads: MeshQuad[];
  atlas: { png: string; width: number; height: number };
  glint: boolean;
  glintTexture?: string;
  display: Partial<Record<DisplayContext, Transform>>;
  guiLight: 'front' | 'side';
  resolvedModels: string[];
  warnings: Warning[];
}

/** Error body of every API route: render error codes plus the HTTP-level codes the server sends. */
export interface ApiError {
  code: ErrorCode | 'BAD_SKIN' | 'BAD_REQUEST' | 'NOT_FOUND' | 'RATE_LIMITED' | 'UNAVAILABLE'
    | 'BAD_SCENE' | 'SCENE_TOO_LARGE' | 'UNKNOWN_SCENE' | 'SCENE_TOO_COMPLEX' | 'SCENE';
  message: string;
}

/** One entry of GET /api/scenes. */
export interface SceneInfoJson { name: string; size: Vec3; blocks: number }

export type PlayerBone = 'head' | 'body' | 'arm_r' | 'arm_l' | 'leg_r' | 'leg_l' | 'wing_r' | 'wing_l';
export interface PlayerPartJson { name: string; bone: PlayerBone; pivot: Vec3; quads: MeshQuad[]; glint: boolean }
/** A hand-held item, or an item model worn on the head (slot `helmet`, bone `head`). */
export interface HeldItemJson { slot: 'mainhand' | 'offhand' | 'helmet'; bone: 'arm_r' | 'arm_l' | 'head'; matrix: number[]; mesh: ItemMeshJson }

/** JSON body of GET /api/player/mesh. Part quads are in pixels (feet at y = 0); held matrices in block units. */
export interface PlayerMeshJson {
  parts: PlayerPartJson[];
  held: HeldItemJson[];
  atlas: { png: string; width: number; height: number };
  glintTexture?: string;
  slim: boolean;
  warnings: Warning[];
  skin: { source: 'default' | 'mojang' | 'url'; model: 'classic' | 'slim' };
}
