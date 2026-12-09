import type { Pack } from './pack';
import type { Components } from './components';
import type { DisplayContext, Transform, Vec3, Warning } from './types';
import type { ItemMesh } from './render';
import type { Quad } from './geometry';
import type { RGBAImage } from './textures';
import { assetPath, withNs } from './ids';
import { buildAtlas } from './atlas';
import { separateCoplanar } from './coplanar';
import { isTranslucent, toMeshQuads } from './mesh-quads';
import { hasGlint } from './player/armour-pieces';
import { compose, rotationX, rotationY, rotationZ, scaling, translation, type Mat4 } from './player/mat4';

const T = (rotation: Vec3, scale: number): Transform => ({ rotation, translation: [0, 0, 0], scale: [scale, scale, scale] });
/** Block-like views for 3D forms (a vanilla block item's display transforms). */
export const FORM3D_DISPLAY: Partial<Record<DisplayContext, Transform>> = {
  gui: T([30, 225, 0], 0.625),
  ground: T([0, 0, 0], 0.25),
  fixed: T([0, 0, 0], 0.5),
  head: T([0, 180, 0], 1),
};

/** Centre at (8,8,8) and shrink (never grow) so the largest side is ≤ 16. */
export function fitToBlock(quads: Quad[]): Quad[] {
  if (!quads.length) return quads;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const q of quads) for (const p of q.positions) for (let a = 0; a < 3; a++) {
    min[a] = Math.min(min[a], p[a]);
    max[a] = Math.max(max[a], p[a]);
  }
  const centre = [0, 1, 2].map((a) => (min[a] + max[a]) / 2);
  const scale = Math.min(1, 16 / Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]));
  return quads.map((q) => ({ ...q, positions: q.positions.map((p) => p.map((v, a) => (v - centre[a]) * scale + 8)) as Quad['positions'] }));
}

/** A finished ItemMesh from 3D-form quads (fitted here), their textures and warnings. */
export function form3dMesh(pack: Pack, itemId: string, solids: Quad[][], images: Map<string, RGBAImage>, warnings: Warning[], resolvedModels: string[], components: Components): ItemMesh {
  const fitted = fitToBlock(separateCoplanar(solids).flat());
  const atlas = buildAtlas(images);
  const translucent = new Set([...images].filter(([, img]) => isTranslucent(img)).map(([id]) => id));
  return {
    item: withNs(itemId),
    quads: toMeshQuads(fitted, atlas, translucent),
    atlas: { png: atlas.png, width: atlas.width, height: atlas.height },
    glint: hasGlint(components),
    glintTexture: pack.read(assetPath('minecraft:misc/enchanted_glint_item', 'textures', '.png')),
    display: FORM3D_DISPLAY,
    guiLight: 'side',
    resolvedModels,
    warnings,
  };
}

/** A model-display transform about the block centre: translation in pixels, rotation XYZ in degrees, then scale. */
export function displayMatrix(t: Transform): Mat4 {
  const r = (d: number) => (d * Math.PI) / 180;
  return compose(
    translation(0.5 + t.translation[0] / 16, 0.5 + t.translation[1] / 16, 0.5 + t.translation[2] / 16),
    rotationX(r(t.rotation[0])), rotationY(r(t.rotation[1])), rotationZ(r(t.rotation[2])),
    scaling(t.scale[0], t.scale[1], t.scale[2]),
    translation(-0.5, -0.5, -0.5),
  );
}
