export const ITEM_ID_RE = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;

export function withNs(id: string): string {
  return id.includes(':') ? id : `minecraft:${id}`;
}

export function stripNs(id: string): string {
  return id.startsWith('minecraft:') ? id.slice('minecraft:'.length) : id;
}

export function assetPath(id: string, kind: 'items' | 'models' | 'textures' | 'equipment' | 'blockstates', ext: string): string {
  const full = withNs(id);
  const colon = full.indexOf(':');
  return `assets/${full.slice(0, colon)}/${kind}/${full.slice(colon + 1)}${ext}`;
}
