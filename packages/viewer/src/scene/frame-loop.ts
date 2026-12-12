export interface FrameLoop {
  /** Something changed: draw a frame (one, however many changes come before it). */
  invalidate(): void;
  /** Off screen nothing is drawn; coming back draws a frame. */
  setVisible(visible: boolean): void;
  dispose(): void;
}

/**
 * Renders on demand: a frame runs only after `invalidate()`, and the loop keeps going only while `step` (which draws
 * the frame) says something is still moving: auto-rotation, damping after a drag, an animated glint. A still view
 * costs nothing, which is what matters on low-end machines.
 */
export function createFrameLoop(
  step: () => boolean,
  raf: (cb: () => void) => number = requestAnimationFrame,
  caf: (id: number) => void = cancelAnimationFrame,
): FrameLoop {
  let frame = 0;
  let visible = true;
  let disposed = false;
  let dirty = false;

  const schedule = () => {
    if (!frame && visible && !disposed) frame = raf(run);
  };
  function run() {
    frame = 0;
    dirty = false;
    if (step()) schedule();
  }
  const cancel = () => {
    if (frame) caf(frame);
    frame = 0;
  };

  return {
    invalidate() {
      dirty = true;
      schedule();
    },
    setVisible(v) {
      visible = v;
      if (!v) {
        if (frame) dirty = true; // the cancelled frame is drawn once visible again
        cancel();
      } else if (dirty) {
        schedule();
      }
    },
    dispose() {
      disposed = true;
      cancel();
    },
  };
}
