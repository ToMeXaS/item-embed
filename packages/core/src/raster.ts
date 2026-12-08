import type { MeshQuad, Transform, Vec3 } from './types';
import type { RGBAImage } from './textures';
import { compose, rotationX, rotationY, rotationZ, scaling, transformPoint, translation, type Mat4 } from './player/mat4';

const deg = (d: number) => (d * Math.PI) / 180;
const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

const SIDE_LIGHTS: Vec3[] = [norm([0.2, 1, -0.7]), norm([-0.2, 1, 0.7])];
const FRONT_LIGHTS: Vec3[] = [norm([0.2, 0.3, 1]), norm([-0.2, 0.3, 1])];

/** Minecraft's inventory item lighting (same rule as the viewer's lights): ambient 0.4 + two directional lights. */
export function itemBrightness(normal: Vec3, guiLight: 'front' | 'side'): number {
  const n = norm(normal);
  const [lights, intensity] = guiLight === 'front' ? [FRONT_LIGHTS, 0.3] : [SIDE_LIGHTS, 0.6];
  const diffuse = lights.reduce((s, l) => s + Math.max(0, n[0] * l[0] + n[1] * l[1] + n[2] * l[2]), 0);
  return Math.min(1, 0.4 + intensity * diffuse);
}

export interface RasterInput {
  /** Mesh quads in model pixels (0–16), uvs in atlas space — as produced by renderItem. */
  quads: MeshQuad[];
  atlas: RGBAImage;
  /** The model's display transform (normally `gui`). */
  display?: Transform;
  guiLight: 'front' | 'side';
}

/**
 * Software rasterizer for inventory icons: orthographic view down −Z like Minecraft's item slots (the 16×16
 * model square fills the icon), depth buffer, nearest texture sampling, alpha test, tint and lighting.
 * No GPU needed; meant for small sizes.
 */
export function rasterize(input: RasterInput, size = 64): RGBAImage {
  const t = input.display ?? { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] };
  const model: Mat4 = compose(
    translation(t.translation[0] / 16, t.translation[1] / 16, t.translation[2] / 16),
    rotationX(deg(t.rotation[0])),
    rotationY(deg(t.rotation[1])),
    rotationZ(deg(t.rotation[2])),
    scaling(t.scale[0], t.scale[1], t.scale[2]),
  );
  const rotate: Mat4 = compose(rotationX(deg(t.rotation[0])), rotationY(deg(t.rotation[1])), rotationZ(deg(t.rotation[2])));
  const out = new Uint8Array(size * size * 4);
  const depth = new Float32Array(size * size).fill(-Infinity);
  const { atlas } = input;

  for (const q of input.quads) {
    const pts = [0, 1, 2, 3].map((i) => {
      const p = transformPoint(model, [q.positions[i * 3] / 16 - 0.5, q.positions[i * 3 + 1] / 16 - 0.5, q.positions[i * 3 + 2] / 16 - 0.5]);
      return { x: (p[0] + 0.5) * size, y: (0.5 - p[1]) * size, z: p[2], u: q.uvs[i * 2], v: q.uvs[i * 2 + 1] };
    });
    const light = q.shade ? itemBrightness(transformPoint(rotate, q.normal), input.guiLight) : 1;
    const tint = [((q.tint >> 16) & 255) / 255, ((q.tint >> 8) & 255) / 255, (q.tint & 255) / 255].map((c) => c * light);
    for (const [a, b, c] of [[pts[0], pts[1], pts[2]], [pts[0], pts[2], pts[3]]]) {
      const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      // Corners are TL,TR,BR,BL as seen from outside: facing the camera gives a positive area (y down).
      if (area < 1e-9) continue; // back-facing or degenerate: culled
      const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))), x1 = Math.min(size - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
      const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))), y1 = Math.min(size - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5, py = y + 0.5;
          const w0 = ((b.x - px) * (c.y - py) - (b.y - py) * (c.x - px)) / area;
          const w1 = ((c.x - px) * (a.y - py) - (c.y - py) * (a.x - px)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const z = w0 * a.z + w1 * b.z + w2 * c.z;
          const i = y * size + x;
          if (z <= depth[i]) continue;
          const u = w0 * a.u + w1 * b.u + w2 * c.u, v = w0 * a.v + w1 * b.v + w2 * c.v;
          const tx = Math.min(atlas.width - 1, Math.max(0, Math.floor(u * atlas.width)));
          const ty = Math.min(atlas.height - 1, Math.max(0, Math.floor(v * atlas.height)));
          const s = (ty * atlas.width + tx) * 4;
          if (atlas.data[s + 3] < 26) continue; // alpha test, as in the viewer (0.1)
          depth[i] = z;
          out[i * 4] = Math.round(atlas.data[s] * tint[0]);
          out[i * 4 + 1] = Math.round(atlas.data[s + 1] * tint[1]);
          out[i * 4 + 2] = Math.round(atlas.data[s + 2] * tint[2]);
          out[i * 4 + 3] = 255;
        }
      }
    }
  }
  return { width: size, height: size, data: out };
}
