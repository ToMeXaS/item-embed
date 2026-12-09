/**
 * The pack a playground link asks for (`?pack=nexo-live`): a registered id, `undefined` when none is given, or an
 * error message for a pack this server doesn't have.
 */
export function packFromQuery(search: string, registered: readonly string[]): { id: string } | { error: string } | undefined {
  const pack = new URLSearchParams(search).get('pack')?.trim();
  if (!pack) return undefined;
  if (registered.includes(pack)) return { id: pack };
  return { error: `This server has no pack "${pack}"; showing vanilla. Packs: ${registered.join(', ')}.` };
}

/** The page's query with `pack` set (left out for vanilla, the default). */
export function queryWithPack(search: string, id: string): string {
  const params = new URLSearchParams(search);
  if (id === 'vanilla') params.delete('pack');
  else params.set('pack', id);
  const q = params.toString();
  return q ? `?${q}` : '';
}
