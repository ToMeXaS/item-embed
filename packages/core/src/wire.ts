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

/**
 * One entry of GET /api/scenes. `facing`: the way the uploader was looking, in Minecraft yaw degrees (0 south,
 * 90 west, 180 north, 270 east); absent when the upload didn't say.
 */
export interface SceneInfoJson { name: string; size: Vec3; blocks: number; facing?: number }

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

/** One draw group of a scene: base64 little-endian typed arrays, 4 vertices per quad (TL, TR, BR, BL). */
export interface SceneBuffersJson {
  quads: number;
  /** Float32 ×3 per vertex, in blocks, relative to the origin block's centre (the item's centre). */
  position: string;
  /** Float32 ×2 per vertex, atlas UV. */
  uv: string;
  /** Uint8 ×3 per vertex, sRGB colour = tint × face shade. */
  color: string;
}

/** JSON body of GET /api/scenes/:name/mesh. */
export interface SceneMeshJson {
  size: Vec3;
  origin: Vec3;
  atlas: { png: string; width: number; height: number };
  groups: { opaque: SceneBuffersJson; translucent: SceneBuffersJson };
  warnings: string[];
  /** As in SceneInfoJson: the viewer turns the scene so a player looks this way. */
  facing?: number;
}
