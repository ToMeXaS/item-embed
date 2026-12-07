import type { ItemMesh } from '@mcr/core';
import type { ItemMeshJson } from '@mcr/core/wire';

export function toWire(mesh: ItemMesh): ItemMeshJson {
  return {
    ...mesh,
    atlas: { ...mesh.atlas, png: Buffer.from(mesh.atlas.png).toString('base64') },
    glintTexture: mesh.glintTexture ? Buffer.from(mesh.glintTexture).toString('base64') : undefined,
  };
}
