import { describe, it, expect, vi } from 'vitest';
import { createFrameLoop } from '../src/scene/frame-loop';

/** A fake requestAnimationFrame: frames run only when the test calls `run()`. */
function fakeRaf() {
  let next = 1;
  const pending = new Map<number, () => void>();
  return {
    raf: (cb: () => void) => { const id = next++; pending.set(id, cb); return id; },
    caf: (id: number) => void pending.delete(id),
    /** Runs the frames scheduled so far (not ones they schedule); returns how many ran. */
    run() {
      const now = [...pending.values()];
      pending.clear();
      now.forEach((cb) => cb());
      return now.length;
    },
    get scheduled() { return pending.size; },
  };
}

describe('createFrameLoop', () => {
  it('draws nothing until something changes', () => {
    const f = fakeRaf();
    const step = vi.fn(() => false);
    createFrameLoop(step, f.raf, f.caf);
    expect(f.scheduled).toBe(0);
    expect(step).not.toHaveBeenCalled();
  });

  it('draws one frame per change, however many changes come before it', () => {
    const f = fakeRaf();
    const step = vi.fn(() => false);
    const loop = createFrameLoop(step, f.raf, f.caf);
    loop.invalidate();
    loop.invalidate();
    loop.invalidate();
    expect(f.run()).toBe(1);
    expect(step).toHaveBeenCalledTimes(1);
    expect(f.scheduled).toBe(0); // and then stops: the frame said nothing is moving
  });

  it('keeps drawing while a frame says something is still moving, then stops', () => {
    const f = fakeRaf();
    let moving = 3;
    const step = vi.fn(() => --moving > 0);
    const loop = createFrameLoop(step, f.raf, f.caf);
    loop.invalidate();
    while (f.run());
    expect(step).toHaveBeenCalledTimes(3);
    expect(f.scheduled).toBe(0);
  });

  it('draws nothing while hidden, and catches up once when shown again', () => {
    const f = fakeRaf();
    const step = vi.fn(() => true); // e.g. auto-rotating: wants every frame
    const loop = createFrameLoop(step, f.raf, f.caf);
    loop.invalidate();
    f.run();
    loop.setVisible(false);
    expect(f.run()).toBe(0); // the pending frame was cancelled
    loop.invalidate();
    expect(f.scheduled).toBe(0); // changes while hidden draw nothing...
    loop.setVisible(true);
    expect(f.run()).toBe(1); // ...until it is visible again
    expect(step).toHaveBeenCalledTimes(2);
  });

  it('stops for good when disposed', () => {
    const f = fakeRaf();
    const loop = createFrameLoop(() => true, f.raf, f.caf);
    loop.invalidate();
    loop.dispose();
    expect(f.run()).toBe(0);
    loop.invalidate();
    expect(f.scheduled).toBe(0);
  });
});
