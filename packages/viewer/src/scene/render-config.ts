/**
 * Renderer settings that keep Minecraft models artifact-free:
 * - No MSAA: with multisampling, edge pixels are shaded at the pixel centre even when it lies outside the
 *   triangle, so the texture coordinate is extrapolated past the face and picks up neighbouring texels of
 *   tightly packed (Blockbench) textures — visible as coloured/dotted borders. Minecraft renders without MSAA.
 * - Depth range: core raises later coplanar faces by 0.01 model px (COPLANAR_EPSILON) instead of letting them
 *   z-fight; near/maxDistance keep the depth buffer's resolution well below that gap at every zoom level.
 */
export const RENDERER = { antialias: false } as const;

/** maxPan: how far (scene units) panning or cursor zoom may move the orbit point from the model's centre. */
export const CAMERA = { fov: 30, near: 0.1, far: 40, minDistance: 0.6, maxDistance: 12, maxPan: 2 } as const;
