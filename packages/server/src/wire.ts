import type { ItemMesh, PlayerMesh, SceneBuffers, SceneMesh } from '@mcr/core';
import type { ItemMeshJson, PlayerMeshJson, SceneBuffersJson, SceneMeshJson } from '@mcr/core/wire';
import type { SkinResult } from './skins';

export function toWire(mesh: ItemMesh): ItemMeshJson {
  return {
    ...mesh,
    atlas: { ...mesh.atlas, png: Buffer.from(mesh.atlas.png).toString('base64') },
    glintTexture: mesh.glintTexture ? Buffer.from(mesh.glintTexture).toString('base64') : undefined,
  };
}

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

const typed = (a: Float32Array | Uint8Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
const buffersWire = (b: SceneBuffers): SceneBuffersJson => ({ quads: b.quads, position: typed(b.position), uv: typed(b.uv), color: typed(b.color) });

export function toSceneWire(mesh: SceneMesh): SceneMeshJson {
  return {
    size: mesh.size,
    origin: mesh.origin,
    atlas: { ...mesh.atlas, png: b64(mesh.atlas.png) },
    groups: { opaque: buffersWire(mesh.opaque), translucent: buffersWire(mesh.translucent) },
    warnings: mesh.warnings,
  };
}

export function toPlayerWire(mesh: PlayerMesh, skin: SkinResult): PlayerMeshJson {
  return {
    parts: mesh.parts,
    held: mesh.held.map((h) => ({ ...h, mesh: toWire(h.mesh) })),
    atlas: { ...mesh.atlas, png: b64(mesh.atlas.png) },
    glintTexture: mesh.glintTexture ? b64(mesh.glintTexture) : undefined,
    slim: mesh.slim,
    warnings: mesh.warnings,
    skin: { source: skin.source, model: mesh.slim ? 'slim' : 'classic' },
  };
}
