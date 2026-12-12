export type PageView = 'playground' | 'guide';

/** The page shows one half at a time: the guide for #how-to-use and its sections, the playground for anything else. */
export function viewForHash(hash: string, guideIds: ReadonlySet<string>): PageView {
  const id = decodeURIComponent(hash.replace(/^#/, ''));
  return guideIds.has(id) ? 'guide' : 'playground';
}
