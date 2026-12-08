/** What the scrollbar needs from the scrolled element. */
export interface ScrollState { scrollTop: number; scrollHeight: number; clientHeight: number }

const range = (s: Pick<ScrollState, 'scrollHeight' | 'clientHeight'>) => Math.max(0, s.scrollHeight - s.clientHeight);

/** Handle offset from the top of the track (px) for a scroll position. */
export function thumbOffset(s: ScrollState, trackHeight: number, thumbHeight: number): number {
  const max = range(s);
  if (max === 0) return 0;
  return (Math.min(max, Math.max(0, s.scrollTop)) / max) * (trackHeight - thumbHeight);
}

/** Scroll position for a handle offset (px), clamped to the track. */
export function scrollForThumb(offset: number, s: Pick<ScrollState, 'scrollHeight' | 'clientHeight'>, trackHeight: number, thumbHeight: number): number {
  const travel = trackHeight - thumbHeight;
  if (travel <= 0) return 0;
  return (Math.min(travel, Math.max(0, offset)) / travel) * range(s);
}

/**
 * A creative-inventory scrollbar for `scroller` (whose own scrollbar is hidden): the handle follows scrolling,
 * can be dragged, and a press on the track jumps there and keeps dragging, as in Minecraft. Returns a function
 * to call after the content changes.
 */
export function attachScrollbar(scroller: HTMLElement, track: HTMLElement, thumb: HTMLElement): () => void {
  const sync = () => {
    const disabled = range(scroller) === 0;
    track.classList.toggle('disabled', disabled);
    thumb.style.transform = `translateY(${thumbOffset(scroller, track.clientHeight, thumb.offsetHeight)}px)`;
  };
  let grab: number | null = null; // pointer offset inside the handle while dragging
  const moveTo = (clientY: number) => {
    const top = track.getBoundingClientRect().top;
    scroller.scrollTop = scrollForThumb(clientY - top - (grab ?? 0), scroller, track.clientHeight, thumb.offsetHeight);
  };
  track.addEventListener('pointerdown', (e) => {
    if (range(scroller) === 0) return;
    e.preventDefault();
    const onThumb = e.target === thumb;
    grab = onThumb ? e.clientY - thumb.getBoundingClientRect().top : thumb.offsetHeight / 2;
    track.setPointerCapture(e.pointerId);
    track.classList.add('dragging');
    if (!onThumb) moveTo(e.clientY);
  });
  track.addEventListener('pointermove', (e) => {
    if (grab !== null) moveTo(e.clientY);
  });
  const release = () => {
    grab = null;
    track.classList.remove('dragging');
  };
  track.addEventListener('pointerup', release);
  track.addEventListener('pointercancel', release);
  track.addEventListener('wheel', (e) => {
    scroller.scrollTop += e.deltaY;
    e.preventDefault();
  }, { passive: false });
  scroller.addEventListener('scroll', sync, { passive: true });
  window.addEventListener('resize', sync);
  sync();
  return sync;
}
