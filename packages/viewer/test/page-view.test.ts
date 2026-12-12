import { describe, it, expect } from 'vitest';
import { viewForHash } from '../src/api/page-view';

describe('viewForHash (which half of the page shows: the playground or the guide)', () => {
  const guide = new Set(['how-to-use', 'parameters', 'packs', 'notes']);
  it('shows the playground by default and for #playground', () => {
    expect(viewForHash('', guide)).toBe('playground');
    expect(viewForHash('#', guide)).toBe('playground');
    expect(viewForHash('#playground', guide)).toBe('playground');
  });
  it('shows the guide for #how-to-use and for any of its sections (links into the guide keep working)', () => {
    expect(viewForHash('#how-to-use', guide)).toBe('guide');
    expect(viewForHash('#packs', guide)).toBe('guide');
  });
  it('shows the playground for anything else', () => {
    expect(viewForHash('#nope', guide)).toBe('playground');
  });
});
