import type { DisplayContext, ErrorCode, MeshQuad, Transform, Warning } from './types';

export type { DisplayContext, ErrorCode, MeshQuad, Transform, Warning } from './types';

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

export interface ApiError { code: ErrorCode; message: string }
