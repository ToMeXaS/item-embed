import { describe, it, expect } from 'vitest';
import { CAMERA, RENDERER } from '../src/scene/render-config';

/** core COPLANAR_EPSILON (0.01 model px) in block units — the depth gap between stacked coplanar faces. */
const COPLANAR_GAP_BLOCKS = 0.01 / 16;

describe('render config', () => {
  it('renders without MSAA (pixel-art edges, no texel bleeding from extrapolated edge samples)', () => {
    expect(RENDERER.antialias).toBe(false);
  });

  it('keeps depth precision far finer than the coplanar gap at every allowed zoom', () => {
    // 24-bit perspective depth: smallest resolvable step at distance d ≈ d² / (near · 2^24)
    const worst = CAMERA.maxDistance ** 2 / (CAMERA.near * 2 ** 24);
    expect(worst * 4).toBeLessThan(COPLANAR_GAP_BLOCKS);
    expect(CAMERA.minDistance).toBeGreaterThan(CAMERA.near * 2);
    expect(CAMERA.far).toBeGreaterThan(CAMERA.maxDistance + 2);
  });
});
