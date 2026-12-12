/**
 * Which section the "On this page" menu marks: the last one whose top has scrolled past `line` (px from the top of the
 * viewport), the first before any has, and the last once the page is at its bottom (a short last section never
 * reaches the line). -1 without sections.
 */
export function activeSection(tops: number[], line: number, atBottom: boolean): number {
  if (tops.length === 0) return -1;
  if (atBottom) return tops.length - 1;
  let active = 0;
  tops.forEach((top, i) => {
    if (top <= line) active = i;
  });
  return active;
}

/** Marks the menu link of the section being read (aria-current), following the scroll; returns a re-check. */
export function followSections(links: HTMLAnchorElement[], line = 120): () => void {
  const sections = links.map((a) => document.querySelector<HTMLElement>(a.hash));
  let frame = 0;
  const update = () => {
    frame = 0;
    const present = sections.filter((s): s is HTMLElement => s !== null);
    const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    const active = present[activeSection(present.map((s) => s.getBoundingClientRect().top), line, atBottom)];
    links.forEach((a, i) => {
      if (sections[i] === active) a.setAttribute('aria-current', 'location');
      else a.removeAttribute('aria-current');
    });
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  addEventListener('scroll', schedule, { passive: true });
  addEventListener('resize', schedule);
  update();
  return schedule;
}
