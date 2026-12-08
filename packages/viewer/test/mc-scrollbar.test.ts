import { describe, it, expect } from 'vitest';
import { scrollForThumb, thumbOffset } from '../src/api/mc-scrollbar';

// a 248px viewport over 1000px of slots, a 248px track with a 30px handle (218px of travel)
const view = { scrollHeight: 1000, clientHeight: 248 };

describe('Minecraft-style scrollbar geometry', () => {
  it('puts the handle at the top, bottom and proportionally in between', () => {
    expect(thumbOffset({ ...view, scrollTop: 0 }, 248, 30)).toBe(0);
    expect(thumbOffset({ ...view, scrollTop: 752 }, 248, 30)).toBe(218);
    expect(thumbOffset({ ...view, scrollTop: 376 }, 248, 30)).toBe(109);
  });

  it('keeps the handle at the top when there is nothing to scroll', () => {
    expect(thumbOffset({ scrollTop: 0, scrollHeight: 200, clientHeight: 248 }, 248, 30)).toBe(0);
  });

  it('maps a handle position back to a scroll position, clamped to the track', () => {
    expect(scrollForThumb(109, view, 248, 30)).toBe(376);
    expect(scrollForThumb(-50, view, 248, 30)).toBe(0);
    expect(scrollForThumb(999, view, 248, 30)).toBe(752);
  });
});
