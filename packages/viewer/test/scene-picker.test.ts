import { describe, it, expect } from 'vitest';
import { sceneChoice, sceneNote } from '../src/api/scene-picker';
import { embedUrl, initialState } from '../src/api/embed-url';

describe('sceneChoice', () => {
  it('keeps the selection while the scene exists, falls back to none when it is gone', () => {
    expect(sceneChoice([{ name: 'arena' }, { name: 'spawn' }], 'spawn')).toEqual({ names: ['arena', 'spawn'], selected: 'spawn' });
    expect(sceneChoice([{ name: 'arena' }], 'spawn')).toEqual({ names: ['arena'], selected: null });
    expect(sceneChoice([], null)).toEqual({ names: [], selected: null });
  });
});

describe('sceneNote (the line under a scene in the picker)', () => {
  it('says how big it is and how many blocks it has', () => {
    expect(sceneNote({ size: [9, 2, 9], blocks: 81 })).toBe('9×2×9, 81 blocks');
    expect(sceneNote({ size: [1, 1, 1], blocks: 1 })).toBe('1×1×1, 1 block');
  });
  it('names the way it faces, when the upload saved one (Minecraft yaw: 0 south, 90 west, 180 north, 270 east)', () => {
    expect(sceneNote({ size: [9, 2, 9], blocks: 81, facing: 172.5 })).toBe('9×2×9, 81 blocks, faces north');
    expect(sceneNote({ size: [9, 2, 9], blocks: 81, facing: 270 })).toBe('9×2×9, 81 blocks, faces east');
    expect(sceneNote({ size: [9, 2, 9], blocks: 81, facing: 350 })).toBe('9×2×9, 81 blocks, faces south');
  });
});

describe('the scene stays out of embed links', () => {
  it('embedUrl ignores state.scene', () => {
    const s = { ...initialState(), scene: 'spawn' };
    expect(embedUrl('http://x', s)).not.toContain('scene');
  });
});
