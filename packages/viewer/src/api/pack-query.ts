export type PackChoice = { mode: 'registered'; id: string } | { mode: 'url'; url: string };

/**
 * The pack a playground link asks for (`?pack=nexo-live` or `?pack=https://…/pack.zip`): a registered id, a pack
 * URL, `undefined` when none is given, or an error message for an unknown id.
 */
export function packFromQuery(search: string, registered: readonly string[]): PackChoice | { error: string } | undefined {
  const pack = new URLSearchParams(search).get('pack')?.trim();
  if (!pack) return undefined;
  if (/^https?:\/\//i.test(pack)) return { mode: 'url', url: pack };
  if (registered.includes(pack)) return { mode: 'registered', id: pack };
  return { error: `This server has no pack "${pack}"; showing vanilla. Packs: ${registered.join(', ')}.` };
}

/** The page's query with `pack` set to the choice (left out for vanilla, the default). */
export function queryWithPack(search: string, choice: PackChoice): string {
  const params = new URLSearchParams(search);
  const value = choice.mode === 'url' ? choice.url : choice.id;
  if (choice.mode === 'registered' && value === 'vanilla') params.delete('pack');
  else params.set('pack', value);
  const q = params.toString();
  return q ? `?${q}` : '';
}
