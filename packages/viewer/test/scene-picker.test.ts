import { describe, it, expect } from 'vitest';
import { sceneChoice } from '../src/api/scene-picker';
import { embedUrl, initialState } from '../src/api/embed-url';

describe('sceneChoice', () => {
  it('keeps the selection while the scene exists, falls back to none when it is gone', () => {
    expect(sceneChoice([{ name: 'arena' }, { name: 'spawn' }], 'spawn')).toEqual({ names: ['arena', 'spawn'], selected: 'spawn' });
    expect(sceneChoice([{ name: 'arena' }], 'spawn')).toEqual({ names: ['arena'], selected: null });
    expect(sceneChoice([], null)).toEqual({ names: [], selected: null });
  });
});

describe('the scene stays out of embed links', () => {
  it('embedUrl ignores state.scene', () => {
    const s = { ...initialState(), scene: 'spawn' };
    expect(embedUrl('http://x', s)).not.toContain('scene');
  });
});
